import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { CatalogIndex, CatalogWarning, SkillRecord, StashConfiguration } from "../types.js";
import { INDEX_SCHEMA_VERSION, StashError } from "../types.js";
import { scanCatalog } from "./catalog-index.js";
import { classifyIndexes, readClassifications } from "./classification.js";
import { attachExamples, readExamples } from "./examples.js";
import { projectManagedCopies } from "./managed-projection.js";
import { recyclePath } from "./recycle-bin.js";
import { sha256 } from "./util.js";

export interface CatalogSnapshot {
  version: typeof INDEX_SCHEMA_VERSION;
  key: string;
  fingerprint: string;
  generatedAt: string;
  indexes: CatalogIndex[];
  copies: SkillRecord[];
  warnings: CatalogWarning[];
  failures: Array<{ catalogId: string; message: string }>;
}

async function revision(root?: string): Promise<string> {
  if (!root) return "";
  const metadata = path.join(root, ".stash");
  try {
    await lstat(path.join(metadata, "lifecycle.lock"));
    throw new StashError("lifecycle-busy", "The managed store is being changed. Retry when the operation finishes.", 4);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    const parent = await lstat(metadata);
    const file = path.join(metadata, "revision");
    const info = await lstat(file);
    if (!parent.isDirectory() || parent.isSymbolicLink() || !info.isFile() || info.isSymbolicLink() || info.size > 1024) {
      throw new StashError("unsafe-managed-layout", "Snapshot revision must be a regular file in the managed metadata directory.", 3);
    }
    return await readFile(file, "utf8");
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return ""; throw error; }
}

function validRecord(record: SkillRecord): boolean {
  const source = record?.source;
  return !!record && typeof record.ref === "string" && typeof record.catalogId === "string" &&
    typeof record.name === "string" && typeof record.description === "string" &&
    (record.group === undefined || typeof record.group === "string") &&
    (record.purpose === undefined || typeof record.purpose === "string") &&
    typeof record.contentHash === "string" && !!source && typeof source === "object" && !Array.isArray(source) &&
    (source.id === undefined || typeof source.id === "string") &&
    (source.displayName === undefined || typeof source.displayName === "string") &&
    (source.url === undefined || typeof source.url === "string");
}

/** One disposable snapshot. Only refresh and lifecycle changes trigger a scan. */
export async function loadSnapshot(configuration: StashConfiguration, cacheDir: string, now: () => number, force = false): Promise<CatalogSnapshot> {
  const before = await revision(configuration.managedRoot);
  const key = sha256(JSON.stringify({ catalogs: configuration.catalogs, managedRoot: configuration.managedRoot, revision: before }));
  const file = path.join(cacheDir, "catalog.json");
  if (!force) {
    try {
      const cached = JSON.parse(await readFile(file, "utf8")) as CatalogSnapshot;
      if (cached.version === INDEX_SCHEMA_VERSION && cached.key === key &&
          Array.isArray(cached.indexes) && Array.isArray(cached.copies) && Array.isArray(cached.warnings) && typeof cached.fingerprint === "string" &&
          Array.isArray(cached.failures) && cached.failures.every(failure => failure && typeof failure.catalogId === "string" && typeof failure.message === "string") &&
          cached.copies.every(validRecord) && cached.indexes.every(index => Array.isArray(index.records) && Array.isArray(index.warnings) && index.records.every(validRecord))) return cached;
    } catch { /* Missing or corrupt derived data is rebuilt. */ }
  }
  const indexes: CatalogIndex[] = [];
  const failures: CatalogSnapshot["failures"] = [];
  for (const catalog of configuration.catalogs.filter(c => c.enabled !== false)) {
    try { indexes.push((await scanCatalog(catalog, now)).index); }
    catch (error) { failures.push({ catalogId: catalog.id, message: `Catalog "${catalog.id}" could not be scanned: ${String(error)}` }); }
  }
  const projected = await projectManagedCopies(indexes, configuration.managedRoot);
  const visible = new Set(projected.indexes.flatMap(index => index.records.map(record => record.ref)));
  const copies = indexes.flatMap(index => index.records.filter(record => !visible.has(record.ref)));
  if (before !== await revision(configuration.managedRoot)) {
    throw new StashError("catalog-changed", "Catalog changed during indexing. Retry the request.", 4);
  }
  const result: CatalogSnapshot = {
    version: INDEX_SCHEMA_VERSION, key,
    fingerprint: sha256(JSON.stringify({ indexes: projected.indexes.map(index => ({ catalogId: index.catalogId, records: index.records, warnings: index.warnings })), copies, failures })),
    generatedAt: new Date(now()).toISOString(),
    indexes: projected.indexes,
    copies,
    warnings: [],
    failures,
  };
  await mkdir(cacheDir, { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(result), { encoding: "utf8", flag: "wx" });
  try {
    for (let attempt = 0; ; attempt++) {
      try { await rename(temporary, file); break; }
      catch (error) {
        // Windows can briefly deny concurrent replacement; never retry indefinitely.
        if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM" || attempt === 4) throw error;
        await delay(20 * (attempt + 1));
      }
    }
  }
  catch (error) { await recyclePath(temporary).catch(() => undefined); throw error; }
  return result;
}

/**
 * Local notes (classification, keywords, examples) are merged at read time,
 * not cached in the snapshot, so writing a note never forces a rescan.
 * Both files are small; an unreadable example index degrades to a warning.
 */
/** The fingerprint covers snapshot and notes, so list cursors follow both. */
export async function withNotes(snapshot: CatalogSnapshot, managedRoot?: string): Promise<CatalogSnapshot> {
  const metadata = await readClassifications(managedRoot);
  const warnings: CatalogWarning[] = [];
  const examples = await readExamples(managedRoot).catch((error: unknown) => {
    warnings.push({ code: "examples-unreadable", message: `${error instanceof Error ? error.message : String(error)} Fix or remove the file; cards show no examples until then.` });
    return { version: 1 as const, examples: {} };
  });
  const classified = classifyIndexes(snapshot.indexes, metadata);
  const copyIndex: CatalogIndex = {
    schemaVersion: INDEX_SCHEMA_VERSION, catalogId: "(copies)", root: "", generatedAt: "", fingerprint: "", records: snapshot.copies, warnings: [],
  };
  // Copy warnings stay out: copies only show in catalog-scoped requests.
  const copies = attachExamples(classifyIndexes([copyIndex], metadata).indexes, examples).flatMap(index => index.records);
  return {
    ...snapshot,
    indexes: attachExamples(classified.indexes, examples),
    copies,
    warnings: [...snapshot.warnings, ...classified.warnings, ...warnings],
    fingerprint: sha256(`${snapshot.fingerprint}
${sha256(JSON.stringify(metadata))}
${sha256(JSON.stringify(examples))}`),
  };
}
