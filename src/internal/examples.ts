import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CatalogIndex, ExampleKind, ExampleRole, SkillExampleSummary } from "../types.js";
import { StashError } from "../types.js";
import { recyclePath } from "./recycle-bin.js";
import { fingerprintTree } from "./tree-fingerprint.js";
import { sha256 } from "./util.js";

/**
 * One representative example per skill ref, bound to the SKILL.md hash it was
 * registered against. Files are stored by content hash, so a replacement is a
 * single index write and a failed one leaves the previous example intact.
 */
export interface ExampleAsset {
  role: ExampleRole;
  hash: string;
  ext: string;
}

export interface ExampleEntry {
  skillHash: string;
  /**
   * Hash of the whole skill folder at registration. Cards follow the cheap
   * SKILL.md hash; opening an example also compares the folder, so a changed
   * script or asset marks it stale too. Absent on older entries.
   */
  treeHash?: string;
  request?: string;
  source?: string;
  assets: ExampleAsset[];
}

export interface ExampleFile {
  version: 1;
  examples: Record<string, ExampleEntry>;
}

const IMAGE = new Map([[".png", "image/png"], [".gif", "image/gif"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".webp", "image/webp"]]);
const TEXT = new Map([[".txt", "text/plain"], [".md", "text/markdown"]]);
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_BYTES = 64 * 1024;
export const MAX_REQUEST_LENGTH = 500;
export const MAX_SOURCE_LENGTH = 200;

/** Role sets that make a valid example; the kind is derived, never stored. */
const ROLES = new Set<unknown>(["before", "after", "result", "reference"]);
const SHAPES: Array<[ExampleKind, ExampleRole[]]> = [
  ["before-after", ["before", "after"]],
  ["result", ["result"]],
  ["reference", ["reference"]],
];

export const examplesPath = (root: string): string => path.join(root, ".stash", "examples.json");
export const assetsDirectory = (root: string): string => path.join(root, ".stash", "examples");
export const assetPath = (root: string, asset: ExampleAsset): string => path.join(assetsDirectory(root), `${asset.hash.slice(7)}${asset.ext}`);
export const mediaTypeOf = (ext: string): string | undefined => IMAGE.get(ext) ?? TEXT.get(ext);
export const isText = (ext: string): boolean => TEXT.has(ext);

export function kindOf(roles: ExampleRole[]): ExampleKind | undefined {
  const sorted = [...roles].sort().join(",");
  return SHAPES.find(([, shape]) => [...shape].sort().join(",") === sorted)?.[0];
}

/** What the card shows: the kind and the format of the asset that answers it. */
export function summarize(entry: ExampleEntry): SkillExampleSummary | undefined {
  const kind = kindOf(entry.assets.map(asset => asset.role));
  const shown = entry.assets.find(asset => asset.role !== "before");
  if (!kind || !shown) return undefined;
  return { kind, format: isText(shown.ext) ? "text" : shown.ext.slice(1) };
}

/** Control and bidirectional override characters could rewrite terminal output. */
export const UNSAFE_TEXT = /[\p{Cc}‪-‮⁦-⁩]/u;

export function validateLine(value: string | undefined, label: string, limit: number): void {
  if (value !== undefined && (!value.trim() || value.length > limit || UNSAFE_TEXT.test(value))) {
    throw new StashError("invalid-example", `${label} is one line of 1–${limit} characters without control characters.`, 2);
  }
}

function validEntry(entry: ExampleEntry): boolean {
  return !!entry && typeof entry === "object" && /^sha256:[a-f0-9]{64}$/u.test(entry.skillHash) &&
    (entry.treeHash === undefined || /^sha256:[a-f0-9]{64}$/u.test(entry.treeHash)) &&
    (entry.request === undefined || typeof entry.request === "string") &&
    (entry.source === undefined || typeof entry.source === "string") &&
    Array.isArray(entry.assets) &&
    entry.assets.every(asset => asset && ROLES.has(asset.role) && /^sha256:[a-f0-9]{64}$/u.test(asset.hash) && mediaTypeOf(asset.ext) !== undefined) &&
    kindOf(entry.assets.map(asset => asset.role)) !== undefined;
}

/** The folder hash of the skill whose SKILL.md is at `skillFile`, or undefined. */
export async function skillTreeHash(skillFile: string): Promise<string | undefined> {
  try { return (await fingerprintTree(path.dirname(skillFile))).treeHash; }
  catch { return undefined; }
}

export async function readExamples(root?: string): Promise<ExampleFile> {
  if (!root) return { version: 1, examples: {} };
  try {
    const parent = await lstat(path.join(root, ".stash"));
    const file = examplesPath(root);
    const info = await lstat(file);
    if (!parent.isDirectory() || parent.isSymbolicLink() || !info.isFile() || info.isSymbolicLink() || info.size > 16_777_216) {
      throw new Error("Example metadata must be a regular local file (at most 16 MiB).");
    }
    const data = JSON.parse(await readFile(file, "utf8")) as ExampleFile;
    if (data.version !== 1 || !data.examples || typeof data.examples !== "object" || Array.isArray(data.examples) ||
        !Object.values(data.examples).every(validEntry)) throw new Error("Invalid example file.");
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, examples: {} };
    throw new StashError("invalid-example", `Cannot read example metadata: ${String(error)}`, 5);
  }
}

export interface LoadedAsset {
  role: ExampleRole;
  ext: string;
  buffer: Buffer;
}

/**
 * Reads one named file after checking it is a regular file (not a link) with
 * an allowed extension and size. Runs before the lock, so a refused request
 * never invalidates the list snapshot.
 */
export async function loadAsset(role: ExampleRole, file: string): Promise<LoadedAsset> {
  const raw = path.extname(file).toLowerCase();
  if (!mediaTypeOf(raw)) {
    throw new StashError("invalid-example", `Example files must be PNG, GIF, JPEG, WebP, .txt or .md: "${file}".`, 2);
  }
  let info;
  try { info = await lstat(file); }
  catch { throw new StashError("invalid-example", `Example file not found: "${file}".`, 2); }
  const limit = isText(raw) ? MAX_TEXT_BYTES : MAX_IMAGE_BYTES;
  if (!info.isFile() || info.isSymbolicLink()) throw new StashError("invalid-example", `Example file must be a regular file, not a link: "${file}".`, 2);
  if (info.size > limit) throw new StashError("invalid-example", `Example file exceeds ${limit} bytes: "${file}".`, 2);
  const buffer = await readFile(file);
  if (buffer.length > limit) throw new StashError("invalid-example", `Example file exceeds ${limit} bytes: "${file}".`, 2);
  if (isText(raw) && buffer.includes(0)) throw new StashError("invalid-example", `Text example contains binary data: "${file}".`, 2);
  return { role, ext: raw === ".jpeg" ? ".jpg" : raw, buffer };
}

/**
 * The example file directory must be a real directory in the managed store,
 * never a link, so writes and the sweep cannot reach anywhere else.
 * Returns false when it does not exist and `create` is not set.
 */
export async function safeAssetsDirectory(root: string, create = false): Promise<boolean> {
  const directory = assetsDirectory(root);
  try {
    const info = await lstat(directory);
    if (info.isDirectory() && !info.isSymbolicLink()) return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (!create) return false;
    await mkdir(directory);
    return true;
  }
  throw new StashError("unsafe-managed-layout", `"${directory}" must be a real directory, not a link.`, 3);
}

/**
 * Caller holds the lifecycle lock. Identical content shares one file; it is
 * rewritten every time, so registering again repairs a damaged copy.
 */
export async function saveAsset(root: string, loaded: LoadedAsset): Promise<ExampleAsset> {
  const asset: ExampleAsset = { role: loaded.role, hash: sha256(loaded.buffer), ext: loaded.ext };
  await safeAssetsDirectory(root, true);
  await atomicWrite(assetPath(root, asset), loaded.buffer);
  return asset;
}

/** Caller holds the lifecycle lock. Unreferenced files are swept afterwards. */
export async function writeExamples(root: string, data: ExampleFile): Promise<void> {
  // Refuse a linked directory before committing anything.
  const sweep = await safeAssetsDirectory(root);
  await atomicWrite(examplesPath(root), `${JSON.stringify(data, null, 2)}\n`);
  const used = new Set(Object.values(data.examples).flatMap(entry => entry.assets.map(asset => path.basename(assetPath(root, asset)))));
  if (!sweep) return;
  for (const name of await readdir(assetsDirectory(root))) {
    if (!used.has(name)) await recyclePath(path.join(assetsDirectory(root), name)).catch(() => undefined);
  }
}

async function atomicWrite(file: string, content: string | Buffer): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, content, { flag: "wx" });
  try { await rename(temporary, file); }
  catch (error) { await recyclePath(temporary).catch(() => undefined); throw error; }
}

/** Cards carry an example only while it matches the current SKILL.md. */
export function attachExamples(indexes: CatalogIndex[], data: ExampleFile): CatalogIndex[] {
  if (!Object.keys(data.examples).length) return indexes;
  return indexes.map(index => ({ ...index, records: index.records.map(record => {
    const entry = Object.hasOwn(data.examples, record.ref) ? data.examples[record.ref] : undefined;
    const example = entry && entry.skillHash === record.contentHash ? summarize(entry) : undefined;
    return example ? { ...record, example } : record;
  }) }));
}
