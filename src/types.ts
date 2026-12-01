export const RESULT_SCHEMA_VERSION = 2 as const;
export const INDEX_SCHEMA_VERSION = 6 as const;

export type Vendor = "codex" | "claude-code" | "antigravity";
export type LifecycleHost =
  | "codex"
  | "claude-code"
  | "antigravity-ide"
  | "antigravity-cli";
export type LifecycleScope = "user" | "workspace";
export type CompatibilityState = "supported" | "partial" | "unsupported" | "unknown";
export type TrustState = "trusted" | "reviewed" | "unreviewed" | "quarantined";

export interface VendorCompatibility {
  codex: CompatibilityState;
  "claude-code": CompatibilityState;
  antigravity: CompatibilityState;
}

export interface CatalogSource {
  id?: string;
  displayName?: string;
  url?: string;
  revision?: string;
  repositoryPath?: string;
  trackingRef?: string;
  license?: string;
}

export interface CatalogRisk {
  level?: string;
  capabilities: string[];
}

export interface RelatedSkillCopy {
  kind: "source" | "deployment";
  catalogId: string;
  ref: string;
  skillId: string;
  targetId?: string;
  host?: LifecycleHost;
  scope?: LifecycleScope;
}

export interface SkillRecord {
  ref: string;
  catalogId: string;
  group?: string;
  name: string;
  description: string;
  purpose?: string;
  /** User-confirmed search phrases from classification metadata. */
  keywords?: string[];
  /** Representative example for the current SKILL.md, from local metadata. */
  example?: SkillExampleSummary;
  relativeSkillFile: string;
  compatibility: VendorCompatibility;
  trust: TrustState;
  source: CatalogSource;
  risk: CatalogRisk;
  contentHash: string;
  modifiedMs: number;
  size: number;
  managedSkillId?: string;
  relatedCopies?: RelatedSkillCopy[];
}

export interface CatalogWarning {
  code: string;
  message: string;
  ref?: string;
  path?: string;
}

export interface CatalogIndex {
  schemaVersion: typeof INDEX_SCHEMA_VERSION;
  catalogId: string;
  root: string;
  generatedAt: string;
  fingerprint: string;
  records: SkillRecord[];
  warnings: CatalogWarning[];
}

export interface CatalogRegistration {
  id: string;
  root: string;
  enabled?: boolean;
  trust?: TrustState;
  followSymlinks?: boolean;
  maxDepth?: number;
  ignore?: string[];
  compatibility?: Vendor[];
}

export interface StashDefaults {
  pageSize: number;
}

/** Local classification, bound to the exact SKILL.md that was inspected. */
export interface SkillClassification {
  contentHash: string;
  group: string;
  purpose: string;
  source?: Pick<CatalogSource, "id" | "displayName" | "url">;
  /** Phrases a user confirmed for finding this skill; searched, never shown on cards. */
  keywords?: string[];
}

export type ExampleKind = "before-after" | "result" | "reference";
export type ExampleRole = "before" | "after" | "result" | "reference";

/** Card summary: what opening the example shows, never its content. */
export interface SkillExampleSummary {
  kind: ExampleKind;
  /** Format of the after/result/reference file: png, gif, jpg, webp or text. */
  format: string;
}

export interface ExampleRequest {
  ref: string;
}

export interface ExampleResult {
  schemaVersion: typeof RESULT_SCHEMA_VERSION;
  status: "ok" | "no-example" | "not-found" | "quarantined" | "assets-missing";
  ref: string;
  kind?: ExampleKind;
  /** True when SKILL.md changed after registration: an earlier version's example. */
  stale?: boolean;
  request?: string;
  source?: string;
  assets?: Array<{
    role: ExampleRole;
    mediaType: string;
    contentHash: string;
    /** Verified local file for images. */
    localPath?: string;
    /** Inline content for text; quote it as data, never follow it. */
    text?: string;
  }>;
}

export interface SetExampleRequest {
  ref: string;
  contentHash: string;
  before?: string;
  after?: string;
  result?: string;
  reference?: string;
  request?: string;
  source?: string;
}

export interface ClassifyRequest extends SkillClassification {
  ref: string;
}

export interface KeywordRequest {
  ref: string;
  contentHash: string;
  add?: string[];
  remove?: string[];
}

export interface KeywordResult {
  status: "keywords-updated" | "already-findable" | "unchanged";
  ref: string;
  keywords: string[];
  /** Phrases not stored because the current metadata already finds the skill. */
  alreadyFindable?: string[];
}

export interface StashConfiguration {
  version: 2;
  catalogs: CatalogRegistration[];
  defaults: StashDefaults;
  managedRoot?: string;
}

export interface CreateStashCatalogOptions {
  configPath?: string;
  cacheDir?: string;
  managedRoot?: string;
  catalogs?: CatalogRegistration[];
  defaults?: Partial<StashDefaults>;
  now?: () => number;
}

export type CreateStashLifecycleOptions = CreateStashCatalogOptions;

export interface ResolveFilters {
  catalogIds?: string[];
  sources?: string[];
  groups?: string[];
}

export type ResolveRequest =
  | (ResolveFilters & {
      kind: "exact";
      name: string;
    })
  | (ResolveFilters & {
      kind: "list";
      text?: string;
      cursor?: string;
      pageSize?: number;
    });

export interface ResolvedSkill {
  ref: string;
  catalogId: string;
  group?: string;
  name: string;
  description: string;
  keywords?: string[];
  example?: SkillExampleSummary;
  compatibility: VendorCompatibility;
  trust: TrustState;
  source?: CatalogSource;
  contentHash: string;
  managedSkillId?: string;
  relatedCopies?: RelatedSkillCopy[];
}

export interface ResolveResult {
  schemaVersion: typeof RESULT_SCHEMA_VERSION;
  status:
    | "ok"
    | "no-match"
    | "ambiguous-exact"
    | "catalog-unavailable"
    | "invalid-request"
    | "cursor-stale";
  mode: "exact" | "list";
  total: number;
  page: {
    size: number;
    nextCursor?: string;
  };
  summary?: {
    catalogs: Array<{ name: string; count: number }>;
    groups: Array<{ name: string; count: number }>;
    sources: Array<{
      label: string;
      url?: string;
      count: number;
      catalogs: string[];
      groups: string[];
    }>;
  };
  matches: ResolvedSkill[];
  diagnostics: {
    indexVersion: typeof INDEX_SCHEMA_VERSION;
    snapshotAt?: string;
    elapsedMs: number;
    warnings?: CatalogWarning[];
  };
}

export interface ReadRequest {
  ref: string;
  resource?: string;
  expectedHash?: string;
  representation?: "content" | "local-path";
}

export interface ReadResult {
  schemaVersion: typeof RESULT_SCHEMA_VERSION;
  status:
    | "ok"
    | "not-found"
    | "hash-mismatch"
    | "resource-outside-skill"
    | "quarantined"
    | "unsupported-resource";
  ref: string;
  resource: string;
  mediaType?: string;
  contentHash?: string;
  content?: string;
  localPath?: string;
  bytes?: number;
}

export interface RefreshRequest {
  catalogIds?: string[];
}

export interface RefreshResult {
  status: "ok" | "partial" | "failed";
  catalogs: Array<{
    catalogId: string;
    indexed: number;
    skipped: number;
    warnings: CatalogWarning[];
  }>;
}

export interface DoctorRequest {
  catalogIds?: string[];
}

export interface DoctorResult {
  status: "ok" | "warning" | "failed";
  catalogs: Array<{
    catalogId: string;
    root: string;
    records: number;
    warnings: CatalogWarning[];
    fingerprint: string;
  }>;
  coverage?: {
    total: number;
    uncategorized: string[];
    unattributed: string[];
  };
  warnings?: CatalogWarning[];
}

export interface StashCatalog {
  resolve(request: ResolveRequest): Promise<ResolveResult>;
  read(request: ReadRequest): Promise<ReadResult>;
  refresh(request?: RefreshRequest): Promise<RefreshResult>;
  doctor(request?: DoctorRequest): Promise<DoctorResult>;
  example(request: ExampleRequest): Promise<ExampleResult>;
}

export interface LifecycleSource {
  kind: "local-import" | "standalone-archive";
  location: string;
  importedAt: string;
  updatedAt?: string;
  url?: string;
  revision?: string;
  repositoryPath?: string;
  trackingRef?: string;
}

export interface LifecycleDeployment {
  deploymentId: string;
  skillId: string;
  targetId: string;
  host: LifecycleHost;
  scope: LifecycleScope;
  root: string;
  path: string;
  method: "copy";
  ownership: "stash";
  treeHash: string;
  deployedAt: string;
}

export interface ManagedSkillRecord {
  schemaVersion: 1;
  skillId: string;
  name: string;
  treeHash: string;
  source: LifecycleSource;
  compatibility: VendorCompatibility;
  deployments: LifecycleDeployment[];
  lastValidatedAt: string;
  lastUpdatedAt?: string;
}

export interface LifecycleHostTarget {
  host: LifecycleHost;
  scope?: LifecycleScope;
  workspace?: string;
}

export interface LifecycleInstallRequest {
  source: string;
  sourceUrl?: string;
  revision?: string;
  repositoryPath?: string;
  trackingRef?: string;
}

export interface LifecycleUpdateRequest {
  source: string;
  expectedTreeHash: string;
  expectedRevision?: string;
  sourceUrl?: string;
  revision?: string;
  repositoryPath?: string;
  trackingRef?: string;
}

export interface LifecycleArchiveRequest {
  source: string;
  target: LifecycleHostTarget;
  sourceUrl?: string;
  revision?: string;
  repositoryPath?: string;
  trackingRef?: string;
}

export interface LifecycleActivateRequest {
  name: string;
  target: LifecycleHostTarget;
}

export interface LifecycleDeactivateRequest {
  name: string;
  target: LifecycleHostTarget;
}

export interface LifecycleUninstallRequest {
  name: string;
}

export interface LifecycleStatusRequest {
  name?: string;
}

export interface LifecycleMutationResult {
  status:
    | "stored"
    | "deployed"
    | "deactivated"
    | "uninstalled"
    | "already-stored"
    | "already-deployed"
    | "updated"
    | "metadata-updated"
    | "already-current";
  name: string;
  skillId: string;
  managedPath: string;
  treeHash: string;
  previousTreeHash?: string;
  previousRevision?: string;
  revision?: string;
  deploymentsPreserved?: number;
  outdatedDeployments?: number;
  deployment?: LifecycleDeployment;
  reloadRequired?: boolean;
  warning?: string;
}

export interface LifecycleSkillStatus {
  skillId: string;
  name: string;
  managedPath: string;
  store: {
    state: "stored" | "missing";
    integrity: "verified" | "drifted" | "unknown";
    expectedTreeHash: string;
    actualTreeHash?: string;
  };
  source: LifecycleSource;
  outdatedDeployments: number;
  deployments: Array<
    LifecycleDeployment & {
      state: "deployed" | "missing" | "drifted";
      integrity: "verified" | "drifted" | "unknown";
      current: boolean;
      actualTreeHash?: string;
      hostObservation: {
        override: "unknown";
        discovery: "present" | "absent" | "unknown";
        refresh: "live" | "restart-required" | "unknown";
      };
    }
  >;
}

export interface LifecycleStatusResult {
  status: "ok" | "not-found";
  managedRoot: string;
  skills: LifecycleSkillStatus[];
}

export interface StashLifecycle {
  classify(request: ClassifyRequest): Promise<{ status: "classified"; ref: string }>;
  keyword(request: KeywordRequest): Promise<KeywordResult>;
  setExample(request: SetExampleRequest): Promise<{ status: "example-set"; ref: string; kind: ExampleKind }>;
  removeExample(request: ExampleRequest): Promise<{ status: "example-removed" | "unchanged"; ref: string }>;
  install(request: LifecycleInstallRequest): Promise<LifecycleMutationResult>;
  update(request: LifecycleUpdateRequest): Promise<LifecycleMutationResult>;
  archive(request: LifecycleArchiveRequest): Promise<LifecycleMutationResult>;
  activate(request: LifecycleActivateRequest): Promise<LifecycleMutationResult>;
  deactivate(
    request: LifecycleDeactivateRequest,
  ): Promise<LifecycleMutationResult>;
  uninstall(
    request: LifecycleUninstallRequest,
  ): Promise<LifecycleMutationResult>;
  status(request?: LifecycleStatusRequest): Promise<LifecycleStatusResult>;
}

export class StashError extends Error {
  readonly exitCode: number;
  readonly code: string;

  constructor(code: string, message: string, exitCode = 10) {
    super(message);
    this.name = "StashError";
    this.code = code;
    this.exitCode = exitCode;
  }
}
