/**
 * Configuration types for chekr user projects.
 *
 * @example chekr.config.js
 * ```js
 * // @ts-check
 * /** @type {import('chekr').ChekrConfig} *\/
 * export default {
 *   checksDir: "./.chekr/checks",
 *   gitignore: ".gitignore",
 *   steps: [{ id: "check_raw_colors", step: 1 }],
 * };
 * ```
 */

declare module "chekr" {
  // ── Primitives ─────────────────────────────────────────────────────────────

  /** Positive integer ≥ 1 (step order, concurrency). */
  export type PositiveInt = number;

  /** Non-empty string. */
  export type NonEmptyString = string;

  /**
   * Filesystem path relative to project root or absolute.
   * Prefer forward slashes on all platforms.
   */
  export type PathLike = string;

  /** `.gitignore`-format file path, or `null` to disable. */
  export type GitignorePath = PathLike | null;

  /** Glob for `include` / `exclude` (brace expansion supported). */
  export type GlobPattern = string;

  /** Extension with dot, e.g. `.tsx`. */
  export type FileExtension = `.${string}`;

  /** Path prefix limiting files for a step. */
  export type ScopePrefix = PathLike;

  /** Ignore block keyword without `-start` / `-end`. */
  export type IgnoreMarker = NonEmptyString;

  /** `check_*.js` basename without `.js`. */
  export type CheckId = `check_${string}`;

  /** `fix_*.js` basename without `.js`. */
  export type FixId = `fix_${string}`;

  export type ScanMode = "full" | "changed" | "staged";
  export type ReporterType = "default" | "json" | "compact";
  export type StepStatus = "pass" | "fail" | "skip";
  export type StepOptions = Record<string, unknown>;
  export type Severity = "error" | "warning" | "info";
  export type AnalysisRecord = StepAnalysis[];

  /** Analysis metrics for a single step execution. */
  export interface StepAnalysis {
    stepId: CheckId;
    stepNumber: PositiveInt;
    name: string;
    status: StepStatus;
    /** ISO 8601 timestamp. */
    timestamp: string;
    /** Execution duration in milliseconds. */
    duration: number;
    /** Total files considered for this step. */
    filesChecked: number;
    /** Count of files that had zero violations. */
    passCount: number;
    /** Count of files that had at least one violation. */
    failCount: number;
    /** Count of files that were ignored via @chekr-ignore or markers. */
    ignoreCount: number;
    /** Total number of violations found in this step. */
    totalViolations: number;
    /** The configuration used for this step run. */
    config?: Record<string, any>;
    /** Subcheckers configurations and results if applicable. */
    children?: StepAnalysis[];
  }

  export interface SubCheckerConfig {
    id: CheckId;
    name?: NonEmptyString;
    description?: string;
    enabled?: boolean;
    config?: StepConstants;
    include?: GlobPattern[];
    exclude?: GlobPattern[];
    gitignore?: GitignorePath;
    extensions?: FileExtension[];
    scope?: ScopePrefix[];
    ignoreMarker?: IgnoreMarker;
    bail?: boolean;
    concurrency?: PositiveInt;
    options?: StepOptions;
    parallel_family?: boolean;
    subCheckers?: SubCheckerConfig[];
  }

  /** 
   * A specific occurrence of a violation in a file.
   * Useful for repo-level checks that find relationships between multiple points.
   */
  export interface ViolationOccurrence {
    file: PathLike;
    line?: number;
    column?: number;
    text?: string;
    snippet?: string;
    context?: string;
  }

  /**
   * Structured violation output.
   * Instead of just a string message, rules can provide deep context.
   */
  export interface Violation {
    message: string;
    checkId?: CheckId;
    step?: PositiveInt;
    severity?: Severity;
    /** The primary file/location where the violation is reported. */
    file?: PathLike;
    line?: number;
    column?: number;
    text?: string;
    /** Related locations (e.g., the original interface in a duplication check). */
    occurrences?: ViolationOccurrence[];
    /** 
     * Internal: Flattened locations for reporters. 
     * Do not use in check functions.
     */
    locations?: Array<ViolationOccurrence & { label?: string }>;
    /** Machine-readable code for filtering/tooling. */
    code?: string;
    /** 
     * Unique identifier for grouping related violations into a single relational report.
     * If multiple violations share the same logicalId, they will be merged.
     */
    logicalId?: string;
    /** 
     * Brief explanation of why this violation matters (e.g. "Security Risk", "Maintenance Cost").
     */
    impact?: string;
    /** Suggested fix description or auto-fix metadata. */
    fix?: string;
    /** Arbitrary structured data for custom reporters. */
    data?: Record<string, unknown>;
  }

  /** Function to report a violation within a check. */
  export type ReportFn = (violation: Violation | string) => void;

  // ── Config ─────────────────────────────────────────────────────────────────

  /**
   * A rule-configurable constant. Either a bare default value or a descriptor
   * carrying a default plus documentation surfaced by `chekr --details <selector>`.
   */
  export type RuleConfigEntry = unknown | { default: unknown; description?: string };

  /** Rule-declared configurable constants (rule defaults or step overrides). */
  export type StepConstants = Record<string, unknown>;

  /** A step target accepted by CLI selectors and selector-scoped overrides. */
  export type StepSelector = CheckId | NonEmptyString | PositiveInt;

  /** Per-step overrides; unset fields inherit from {@link ChekrConfig}. */
  export interface StepConfig {
    id: CheckId;
    /** Human-friendly step name (also a valid selector). */
    name?: NonEmptyString;
    step?: PositiveInt;
    description?: string;
    enabled?: boolean;
    /** Overrides for the rule's declared configurable constants. */
    config?: StepConstants;
    include?: GlobPattern[];
    exclude?: GlobPattern[];
    gitignore?: GitignorePath;
    extensions?: FileExtension[];
    scope?: ScopePrefix[];
    ignoreMarker?: IgnoreMarker;
    bail?: boolean;
    concurrency?: PositiveInt;
    options?: StepOptions;
    parallel_family?: boolean;
    subCheckers?: SubCheckerConfig[];
  }

  /** Loaded from `chekr.config.js` at project root. */
  export interface ChekrConfig {
    checksDir?: PathLike;
    fixesDir?: PathLike;
    marketplace?: {
      /** GitHub repository in "owner/repo" format. */
      repository?: string;
      /** Target branch for publishing/installing (default: "main"). */
      branch?: string;
      /** 
       * Metadata for publishing checks to the marketplace.
       * Keyed by CheckId.
       */
      publish?: Record<string, Omit<import("./marketplace").MarketplaceCheckEntry, "id">>;
    };
    include?: GlobPattern[];
    exclude?: GlobPattern[];
    gitignore?: GitignorePath;
    scanPath?: PathLike;
    scanMode?: ScanMode;
    bail?: boolean;
    parallel?: boolean;
    concurrency?: PositiveInt;
    ignoreMarker?: IgnoreMarker;
    reporter?: ReporterType;
    reportFile?: PathLike | null;
    verbose?: boolean;
    cache?: boolean;
    cacheDir?: PathLike;
    /** Code Graph Context (CGC) configuration for indexing and relationship analysis. */
    cgc?: {
      /** Directory to persist the graph database (default: ".chekr-graph"). */
      persistDir?: PathLike;
      /** Enable automatic indexing during runs (default: false). */
      autoIndex?: boolean;
      /** Max age of the index in milliseconds before it is considered stale (default: 7 days). */
      staleThresholdMs?: number;
      /** Include patterns for indexing (overrides global include). */
      include?: GlobPattern[];
      /** Exclude patterns for indexing (overrides global exclude). */
      exclude?: GlobPattern[];
    };
    analysis?: {
      retention?: {
        maxDays?: number;
        maxRecords?: number;
      };
      keepAggregates?: boolean;
    };
    steps?: StepConfig[];
  }

  /** CLI flags / `run(patch)` merged after file config. */
  export interface CliConfigPatch {
    configPath?: PathLike;
    scanMode?: ScanMode;
    bail?: boolean;
    cache?: boolean;
    parallel?: boolean;
    concurrency?: PositiveInt;
    reporter?: ReporterType;
    reportFile?: PathLike | null;
    verbose?: boolean;
    ignoreMarker?: IgnoreMarker;
    gitignore?: GitignorePath;
    checksDir?: PathLike;
    fixesDir?: PathLike;
    scanPath?: PathLike;
    include?: GlobPattern[];
    exclude?: GlobPattern[];
    skip?: StepSelector[];
    only?: StepSelector[];
    stepOrder?: StepSelector[];
    disable?: StepSelector[];
    enable?: StepSelector[];
    /**
     * Selector-scoped per-step constant overrides parsed from
     * `--<selector>.<KEY>=<value>` flags, keyed by the raw selector.
     */
    stepConfigs?: Record<string, StepConstants>;
    cwd?: PathLike;
    loadFileConfig?: boolean;
    pass?: boolean;
    keepOn?: boolean;
    /** Code Graph Context (CGC) options. */
    full?: boolean;
    status?: boolean;
    reset?: boolean;
    json?: boolean;
  }

  /** After defaults + file + CLI merge. */
  export interface ResolvedChekrConfig
    extends Required<
      Pick<
        ChekrConfig,
        | "checksDir"
        | "fixesDir"
        | "include"
        | "exclude"
        | "gitignore"
        | "scanPath"
        | "bail"
        | "parallel"
        | "concurrency"
        | "ignoreMarker"
        | "reporter"
        | "verbose"
        | "cache"
        | "cacheDir"
        | "cgc"
      >
    > {
    marketplace: {
      repository: string;
      branch: string;
      publish?: Record<string, Omit<import("./marketplace").MarketplaceCheckEntry, "id">>;
    };
    reportFile: PathLike | null;
    scanMode: ScanMode;
    steps?: StepConfig[];
    skip: StepSelector[];
    only: StepSelector[];
    stepOrder?: StepSelector[];
    disable: StepSelector[];
    enable: StepSelector[];
    cwd: PathLike;
  }

  /** Optional third argument to check functions. */
  export interface RunContext {
    ignoreMarker: IgnoreMarker;
    options: StepOptions;
    /**
     * Resolved, step-isolated configurable constants for this step.
     * Precedence: rule `config` default < `chekr.config.js` `steps[].config`
     * < CLI `--<selector>.<KEY>=<value>`.
     */
    config: StepConstants;
    cwd: PathLike;
    stepConfig: StepConfig & ChekrConfig;
    /** 
     * Optimization context for repo-level checks. 
     * Only available in repoFn.
     */
    optimize?: boolean;
    /** Files that haven't changed since last run (if caching is enabled). */
    unmodifiedFiles?: Set<PathLike>;
    /** 
     * Hook to report violations one-by-one. 
     * If used, the check function can return `void` or `undefined`.
     */
    report: ReportFn;
  }
}
