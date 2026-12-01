import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createStashCatalog, createStashLifecycle } from "../src/index.js";
import { createCatalogFixture } from "./helpers.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const GIF = Buffer.from("GIF89a-fixture");

async function fixture() {
  const data = await createCatalogFixture([
    { group: "media", name: "pixel-snapper", description: "Snap sprite pixels to a clean grid." },
    { group: "media", name: "pixelfx", description: "Generate pixel effect animations." },
    { group: "writing", name: "minutes", description: "Turn meeting notes into decisions and actions." },
    { group: "engineering", name: "review", description: "Review code changes." },
    { group: "frontend", name: "review", description: "Review visual interfaces." },
  ]);
  const base = path.dirname(data.root);
  const options = { cacheDir: data.cacheDir, catalogs: [{ id: "test", root: data.root }], managedRoot: path.join(base, "managed") };
  const files = path.join(base, "files");
  await mkdir(files, { recursive: true });
  const file = async (name: string, content: string | Buffer) => {
    await writeFile(path.join(files, name), content);
    return path.join(files, name);
  };
  const catalog = await createStashCatalog(options);
  const skill = async (name: string) => (await catalog.resolve({ kind: "exact", name })).matches[0]!;
  return { ...data, options, file, skill, lifecycle: await createStashLifecycle(options) };
}

async function snapshotFiles(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const full = path.join(entry.parentPath, entry.name);
      out[path.relative(root, full)] = await readFile(full, "utf8");
    }
  }
  return out;
}

test("each example kind is registered, listed by kind and format, and opened by ref", async () => {
  const { root, options, file, skill, lifecycle } = await fixture();
  const before = await snapshotFiles(root);
  const snapper = await skill("pixel-snapper");
  const fx = await skill("pixelfx");
  const minutes = await skill("minutes");

  assert.deepEqual(await lifecycle.setExample({
    ref: snapper.ref, contentHash: snapper.contentHash,
    before: await file("in.png", PNG), after: await file("out.PNG", Buffer.concat([PNG, Buffer.from("x")])),
    request: "이 스프라이트의 픽셀 격자를 맞춰줘", source: "user run",
  }), { status: "example-set", ref: snapper.ref, kind: "before-after" });
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF), request: "불꽃 효과" });
  await lifecycle.setExample({ ref: minutes.ref, contentHash: minutes.contentHash, result: await file("minutes.md", "- 결정: 출시 연기\n") });

  const catalog = await createStashCatalog(options);
  const listed = await catalog.resolve({ kind: "list" });
  assert.equal(listed.total, 5);
  const byName = Object.fromEntries(listed.matches.map(match => [match.ref, match.example]));
  assert.deepEqual(byName[snapper.ref], { kind: "before-after", format: "png" });
  assert.deepEqual(byName[fx.ref], { kind: "result", format: "gif" });
  assert.deepEqual(byName[minutes.ref], { kind: "result", format: "text" });
  assert.equal(listed.matches.filter(match => match.example).length, 3);

  const shown = await catalog.example({ ref: snapper.ref });
  assert.equal(shown.status, "ok");
  assert.equal(shown.kind, "before-after");
  assert.equal(shown.stale, undefined);
  assert.equal(shown.request, "이 스프라이트의 픽셀 격자를 맞춰줘");
  assert.deepEqual(shown.assets?.map(asset => [asset.role, asset.mediaType]), [["before", "image/png"], ["after", "image/png"]]);
  assert.deepEqual(await readFile(shown.assets![0]!.localPath!), PNG);
  assert.ok(shown.assets!.every(asset => asset.localPath!.startsWith(path.join(options.managedRoot, ".stash", "examples"))));
  const text = await catalog.example({ ref: minutes.ref });
  assert.equal(text.assets?.[0]?.text, "- 결정: 출시 연기\n");
  assert.equal(text.assets?.[0]?.localPath, undefined);
  assert.equal((await catalog.example({ ref: (await skill("test:writing/minutes")).ref })).status, "ok");
  assert.equal((await catalog.example({ ref: (await skill("test:engineering/review")).ref })).status, "no-example");

  // Previews never touch the external catalog.
  assert.deepEqual(await snapshotFiles(root), before);
});

test("same-name skills keep their own examples", async () => {
  const { options, file, skill, lifecycle } = await fixture();
  const first = await skill("test:engineering/review");
  const second = await skill("test:frontend/review");
  await lifecycle.setExample({ ref: first.ref, contentHash: first.contentHash, result: await file("a.txt", "engineering") });
  await lifecycle.setExample({ ref: second.ref, contentHash: second.contentHash, result: await file("b.txt", "frontend") });
  const catalog = await createStashCatalog(options);
  assert.equal((await catalog.example({ ref: first.ref })).assets?.[0]?.text, "engineering");
  assert.equal((await catalog.example({ ref: second.ref })).assets?.[0]?.text, "frontend");
});

test("listing reads only the index; a damaged file shows only on open", async () => {
  const { options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  const directory = path.join(options.managedRoot, ".stash", "examples");
  const [stored] = await readdir(directory);
  await writeFile(path.join(directory, stored!), "corrupted");
  const catalog = await createStashCatalog(options);
  assert.deepEqual((await catalog.resolve({ kind: "exact", name: "pixelfx" })).matches[0]?.example, { kind: "result", format: "gif" });
  assert.equal((await catalog.example({ ref: fx.ref })).status, "assets-missing");
  await rm(path.join(directory, stored!));
  assert.equal((await catalog.resolve({ kind: "list" })).total, 5);
  assert.equal((await catalog.example({ ref: fx.ref })).status, "assets-missing");
  // Registering the same file again repairs a missing copy...
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  assert.equal((await (await createStashCatalog(options)).example({ ref: fx.ref })).status, "ok");
  // ...and a corrupted one.
  await writeFile(path.join(directory, stored!), "corrupted again");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  assert.equal((await (await createStashCatalog(options)).example({ ref: fx.ref })).status, "ok");
});

test("a linked example directory is never written, swept or served", async () => {
  const { options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  const directory = path.join(options.managedRoot, ".stash", "examples");
  const outside = path.join(path.dirname(options.managedRoot), "outside");
  await mkdir(outside);
  await writeFile(path.join(outside, "keep.txt"), "not stash data");
  for (const name of await readdir(directory)) await rename(path.join(directory, name), path.join(outside, name));
  await rm(directory, { recursive: true });
  // A junction needs no privilege on Windows; it is a link like any other.
  await symlink(outside, directory, process.platform === "win32" ? "junction" : "dir");
  assert.equal((await (await createStashCatalog(options)).example({ ref: fx.ref })).status, "assets-missing");
  await assert.rejects(lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("new.gif", Buffer.from("GIF89a-new")) }), { code: "unsafe-managed-layout" });
  await assert.rejects(lifecycle.removeExample({ ref: fx.ref }), { code: "unsafe-managed-layout" });
  // Nothing was committed: the example record is still there.
  assert.equal((await (await createStashCatalog(options)).resolve({ kind: "exact", name: "pixelfx" })).matches[0]?.example?.kind, "result");
  assert.equal(await readFile(path.join(outside, "keep.txt"), "utf8"), "not stash data");
});

test("a changed SKILL.md hides the card marker; opening says it is from an earlier version", async () => {
  const { root, options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  const source = path.join(root, "media", "pixelfx", "SKILL.md");
  await writeFile(source, `${await readFile(source, "utf8")}Changed.\n`);
  const catalog = await createStashCatalog(options);
  await catalog.refresh();
  assert.equal((await catalog.resolve({ kind: "exact", name: "pixelfx" })).matches[0]?.example, undefined);
  const shown = await catalog.example({ ref: fx.ref });
  assert.equal(shown.status, "ok");
  assert.equal(shown.stale, true);
});

test("quarantined or removed skills cannot open examples; remove still works", async () => {
  const { root, options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  const minutes = await skill("minutes");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  await lifecycle.setExample({ ref: minutes.ref, contentHash: minutes.contentHash, result: await file("m.txt", "notes") });

  await writeFile(path.join(root, "media", "pixelfx", "stash.meta.yaml"), "schemaVersion: 1\ntrust:\n  state: quarantined\n");
  await rename(path.join(root, "writing", "minutes"), path.join(path.dirname(root), "minutes-moved"));
  const catalog = await createStashCatalog(options);
  await catalog.refresh();
  assert.equal((await catalog.example({ ref: fx.ref })).status, "quarantined");
  assert.equal((await catalog.example({ ref: minutes.ref })).status, "not-found");

  assert.deepEqual(await lifecycle.removeExample({ ref: minutes.ref }), { status: "example-removed", ref: minutes.ref });
  assert.deepEqual(await lifecycle.removeExample({ ref: minutes.ref }), { status: "unchanged", ref: minutes.ref });
  assert.deepEqual(await lifecycle.removeExample({ ref: "toString" }), { status: "unchanged", ref: "toString" });
  await lifecycle.removeExample({ ref: fx.ref });
  // Files nothing references are cleaned up.
  assert.deepEqual(await readdir(path.join(options.managedRoot, ".stash", "examples")), []);
});

test("refused registrations keep the previous example and the snapshot", async (t) => {
  const { options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF), request: "first" });
  const revision = path.join(options.managedRoot, ".stash", "revision");
  const before = await readFile(revision, "utf8").catch(() => "");
  const refuse = (request: Partial<Parameters<typeof lifecycle.setExample>[0]>, code: string) =>
    assert.rejects(lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, ...request }), { code });

  await refuse({ before: await file("b.png", PNG) }, "invalid-argument");
  await refuse({ result: await file("x.gif", GIF), reference: await file("y.png", PNG) }, "invalid-argument");
  await refuse({ result: await file("vector.svg", "<svg/>") }, "invalid-example");
  await refuse({ result: path.join(path.dirname(revision), "missing.png") }, "invalid-example");
  await refuse({ result: await file("big.png", Buffer.alloc(8 * 1024 * 1024 + 1)) }, "invalid-example");
  await refuse({ result: await file("bin.txt", Buffer.from([0x61, 0x00])) }, "invalid-example");
  await refuse({ result: await file("ok.gif", GIF), request: "two\nlines" }, "invalid-example");
  await refuse({ result: await file("ok.gif", GIF), request: "red \u001b[31m text" }, "invalid-example");
  await refuse({ result: await file("ok.gif", GIF), source: "flip ‮ txt" }, "invalid-example");
  await refuse({ result: await file("ok.gif", GIF), contentHash: `sha256:${"0".repeat(64)}` }, "hash-mismatch");
  try {
    await symlink(await file("target.png", PNG), path.join(path.dirname(await file("t", "")), "link.png"));
    await refuse({ result: path.join(path.dirname(await file("t", "")), "link.png") }, "invalid-example");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    t.diagnostic("symlink creation is not permitted here; link rejection not exercised");
  }

  assert.equal(await readFile(revision, "utf8").catch(() => ""), before);
  const shown = await (await createStashCatalog(options)).example({ ref: fx.ref });
  assert.equal(shown.status, "ok");
  assert.equal(shown.request, "first");
});

test("an unreadable example index never blocks browsing and refuses writes without invalidating", async () => {
  const { options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  await writeFile(path.join(options.managedRoot, ".stash", "examples.json"), "{broken");
  const revision = path.join(options.managedRoot, ".stash", "revision");
  const before = await readFile(revision, "utf8").catch(() => "");
  const catalog = await createStashCatalog(options);
  await catalog.refresh();
  const listed = await catalog.resolve({ kind: "list" });
  assert.equal(listed.status, "ok");
  assert.equal(listed.total, 5);
  assert.ok(listed.matches.every(match => !match.example));
  assert.ok(listed.diagnostics.warnings?.some(warning => warning.code === "examples-unreadable"));
  assert.ok((await catalog.doctor()).warnings?.some(warning => warning.code === "examples-unreadable"));
  await assert.rejects(lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) }), { code: "invalid-example" });
  await assert.rejects(lifecycle.removeExample({ ref: fx.ref }), { code: "invalid-example" });
  assert.equal(await readFile(revision, "utf8").catch(() => ""), before);
});

test("writing a note needs no rescan, yet cursors still follow the notes", async () => {
  const { options, skill, lifecycle } = await fixture();
  const catalog = await createStashCatalog(options);
  const page = await catalog.resolve({ kind: "list", pageSize: 2 });
  const revision = path.join(options.managedRoot, ".stash", "revision");
  const before = await readFile(revision, "utf8").catch(() => "");
  const fx = await skill("pixelfx");
  await lifecycle.classify({ ref: fx.ref, contentHash: fx.contentHash, group: "game-art", purpose: "픽셀 효과 애니메이션" });
  assert.equal(await readFile(revision, "utf8").catch(() => ""), before);
  assert.equal((await catalog.resolve({ kind: "exact", name: "pixelfx" })).matches[0]?.group, "game-art");
  assert.equal((await catalog.resolve({ kind: "list", pageSize: 2, cursor: page.page.nextCursor! })).status, "cursor-stale");
});

test("a changed script marks an opened example stale while the card stays", async () => {
  const { root, options, file, skill, lifecycle } = await fixture();
  const fx = await skill("pixelfx");
  await lifecycle.setExample({ ref: fx.ref, contentHash: fx.contentHash, result: await file("fx.gif", GIF) });
  const catalog = await createStashCatalog(options);
  assert.equal((await catalog.example({ ref: fx.ref })).stale, undefined);
  await writeFile(path.join(root, "media", "pixelfx", "render.py"), "print('new')\n");
  assert.equal((await catalog.resolve({ kind: "exact", name: "pixelfx" })).matches[0]?.example?.kind, "result");
  assert.equal((await catalog.example({ ref: fx.ref })).stale, true);
});

test("doctor reports notes left behind by a moved skill", async () => {
  const { root, options, file, skill, lifecycle } = await fixture();
  const minutes = await skill("minutes");
  await lifecycle.classify({ ref: minutes.ref, contentHash: minutes.contentHash, group: "writing", purpose: "회의록 정리" });
  await lifecycle.setExample({ ref: minutes.ref, contentHash: minutes.contentHash, result: await file("m.txt", "notes") });
  await rename(path.join(root, "writing"), path.join(root, "notes"));
  const report = await (await createStashCatalog(options)).doctor();
  assert.deepEqual(report.warnings?.filter(w => w.code === "orphaned-notes").map(w => w.ref), [minutes.ref]);
});
