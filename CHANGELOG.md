# Changelog

## Unreleased

- Writing a note (`classify`, `keyword`, `example set/remove`) no longer
  invalidates the list snapshot. Notes are merged at read time from their two
  small files, so the next list needs no rescan: on a 288-skill store, a list
  right after a write dropped from about 1.8 s to about 0.22 s, and registering
  87 examples (exact + set each) from about 165 s to about 43 s. Plain reads are
  unchanged within noise. A note write no longer
  refreshes outside edits as a side effect; run `refresh` after them. Cursors
  still follow notes. Snapshot index version 7.
- `example show` also compares the whole skill folder hash recorded at
  registration, so a changed script or asset marks the example `stale`. Cards
  keep following the cheaper SKILL.md hash.
- `doctor` reports `orphaned-notes` for classification or examples whose ref
  no longer exists after a move or removal.
- On Windows, a contended lifecycle lock (EPERM, EACCES or EBUSY on the
  publishing rename, or a lock released while its owner is read) retries once
  and then reports `lifecycle-busy` (exit 4) instead of an unexpected error.
- Add skill examples: `example set` stores one representative example per ref
  (`--before`/`--after`, `--result` or `--reference`, with an optional request
  and source) in the managed store, bound to the SKILL.md hash. Compact cards
  carry `example: { kind, format }` while it matches the current SKILL.md;
  `example show` previews it (verified image paths, inline text) without
  loading or running the skill, and reports `stale`, `assets-missing` or
  `quarantined`. `example remove` works for any ref; unreferenced example
  files go to the OS trash. Listing never reads example files. Snapshot index
  version 6.
- Add `keyword` to store user-confirmed search phrases on a classified skill
  (one line, 1–40 characters, at most 8). Phrases the current metadata already
  finds are reported and not stored; `--text` searches stored phrases, compact
  cards omit them. The skill asks once, with the user's own wording, after a
  missed search led to a confirmed choice.
- Lighter browsing payloads: `--view summary` returns category counts and
  `sourceCount` (package list moved to `--view sources`), compact cards drop
  source URLs (still in `--view full` and `exact`), and the skill reads a
  category set of up to 100 skills in one page.
- `list --text` matches every literal term in any order; a double-quoted phrase
  keeps its words adjacent. ASCII terms match only at word starts (`ui` no
  longer matches `build`) with hyphens, underscores, slashes and dots optional
  (`uiux` finds `ui-ux`); non-ASCII terms ignore spacing differences
  (`게임에셋` finds `게임 에셋`). Still no ranking or synonyms.
- Stash stays manual-only on every host: the portable skill and all adapters set
  `disable-model-invocation: true` (Codex ignores the key and keeps using
  `allow_implicit_invocation: false`), so a copy shared with Claude Code or
  Antigravity is not auto-selected either.
- Managed copies no longer claim codex/claude-code/antigravity support by
  default; compatibility stays `unknown` unless a sidecar declares it. New
  managed stores no longer get a `stash.catalog.yaml`: the managed registration
  already fixes its defaults, and an existing file is left in place and ignored.
- The portable skill accepts `$stash` or `/stash`, and explains that
  `supported` is declared compatibility while `unknown` means unverified.
- Adapters use each host's own invocation (`$stash` for Codex, `/stash` for
  Antigravity IDE and CLI); the skill description is written in third person.
- `read` rebuilds only the named skill instead of scanning its whole catalog,
  falling back to a full scan whenever the result could differ.
- A stale classification keeps its category (with `classification-stale`) and
  drops only the purpose, so changed skills stay browsable until reviewed.
  Index schema is 5 so existing snapshot caches rebuild with this rule.
- Replace lexical ranking, query equivalences and alias configuration with
  literal list filters and host-agent selection. Result/config schemas are 2;
  package version is 0.3.0. No compatibility commands or config adapters remain.
- Consolidate local classification into hash-bound managed metadata, expose
  `classify`, and replace per-catalog TTL caches with one mutation-invalidated
  snapshot. Outside edits use explicit `refresh`.
- Default internal lists to 50 compact cards and user-facing candidates to 10;
  preserve exact refs, user selection and guarded lifecycle behavior.

- Reduce the portable skill and human guides to progressive, single-owner
  documentation; make `stash --help` succeed and keep benchmarks and vendor
  validation off unrelated pull-request paths.
- Add a separate `StashLifecycle` Module with a local managed inactive store.
- Add explicit local `install`/`archive`/`activate`/`deactivate`/`status`
  commands with provenance, tree hashes, tracked deployments, and drift guards.
- Add `uninstall` for verified managed skills with zero tracked deployments,
  using recoverable tree and record tombstones without touching sources or hosts.
- Add guarded local `update` with tree/revision compare-and-swap, source identity
  checks, no-copy metadata advances, recoverable replacement journals, and
  explicit outdated-deployment reporting without automatic deployment mutation.
- Harden update recovery with pre-copy journals, commit-time compare-and-swap,
  idempotent authorized cleanup, drift-preserving rollback, contained real
  metadata directories, exact repository-path/tracking-ref provenance for safe
  bulk use, and no implicit fallback to a repository's default ref.
- Apply commit-boundary record/tree checks to metadata-only updates, reject
  partial stored remote provenance, and require archive journal schema 2 without
  automatic migration from earlier archive journal versions.
- Add stable skill/deployment identities, explicit ownership and target records,
  orthogonal status fields, archive journals, guarded dead-owner lock recovery,
  and fail-closed malformed lock handling.
- Fold hash-matching catalog sources and Stash-owned deployments into the
  managed canonical search result while preserving scoped lookup and raw reads.
- Reject workspace lifecycle and Antigravity CLI's flat standalone skill shapes.
- Restrict lifecycle deployment roots to documented vendor user directories;
  arbitrary custom roots are no longer part of the public contract.
- Reject managed-store overlap with configured catalogs, including canonical
  aliases, and fail closed when a lock owner's process state is unknown.
- Make archiving a verified tracked deployment deactivate it coherently while
  preserving the managed canonical copy.
- Harden portable path validation and managed-record projection validation.
- Keep external catalogs, plugins, and vendor settings outside lifecycle write
  authority; reject links, overwrites, detached removals, and remote sources.
- Make a fresh Stash installation useful without catalog configuration by
  auto-discovering its managed store after the first import.
- Unify the public brand, package, repository, and marketplace identifiers as Stash.
- Reject partial-word compact-name matches that promoted unrelated short queries.
- Restore material routing for dense three-term descriptions at a regression-tested threshold.
- Derive generated Adapter versions from the package manifest.
- Fail validation on stale or orphaned generated Adapter files.
- Add source provenance metadata, attribution, and explicit source-scoped routing by ID, repository display name, or URL.
- Version the source-aware index and routing profile, including cursor invalidation and executable golden cases.
- Keep valid ID-less sources in distinct list-output groups.

## 0.1.0

- Publish Stash with `stash` as the invocation ID.
- Add a read-only `StashCatalog` Module and CLI.
- Add deterministic exact lookup and evidence-gated lexical discovery.
- Add complete relevant result counts with cursor pagination.
- Add safe resource reads, hash checks, quarantine, and path containment.
- Add generated Codex, Claude Code, and Antigravity Adapters.
- Add synthetic multilingual fixtures and Interface/security tests.
