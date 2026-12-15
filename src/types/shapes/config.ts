import type {
  CheckerLanguage,
  CheckerName,
  CliText,
  ConcurrencySetting,
  DescriptionText,
  DocstringText,
  ExplicitGroupingMode,
  FamilyType,
  FeatureFlag,
  GitignoreSetting,
  GlobPattern,
  InvocationName,
  IsolationMode,
  ModuleSpecifier,
  OutputFormat,
  OverrideSpecificity,
  ProfileName,
  RawParameterBag,
  ResolvedParameterBag,
  RootCheckerName,
  TargetMode,
  TargetName,
  WorkerCount,
} from "../brands/index.ts";
import type { ExecutionUnit, ProgressUpdate, ResolvedCheckerEntry } from "./checker.ts";
import type { ChekrWarning } from "./errors.ts";
import type { RunEvent } from "./result.ts";

/** Tagged union for grouping configuration. */
export type GroupingConfig = "auto" | "none" | { readonly by: ExplicitGroupingMode };

export interface TargetDefinition {
  readonly root?: CliText;
  readonly mode?: TargetMode;
  readonly include?: readonly GlobPattern[];
  readonly exclude?: readonly GlobPattern[];
  readonly gitignore?: GitignoreSetting;
}

export interface ChildRegistrationPatch {
  readonly enabled?: FeatureFlag;
  readonly target?: TargetName | CliText;
  readonly isolation?: IsolationMode;
  readonly params?: RawParameterBag;
}

export interface CheckerRegistration {
  readonly module: ModuleSpecifier | CliText;
  readonly target: TargetName | CliText;
  readonly isolation?: IsolationMode;
  readonly params?: RawParameterBag;
  readonly children?: Readonly<Record<CliText, ChildRegistrationPatch>>;
}

export interface ProfileConfig {
  readonly failFast?: FeatureFlag;
  readonly grouping?: GroupingConfig;
  readonly format?: OutputFormat;
  readonly concurrency?: ConcurrencySetting;
  readonly isolation?: IsolationMode;
  readonly params?: Readonly<Record<CliText, RawParameterBag>>;
}

export interface InvocationConfig {
  readonly profile?: ProfileName | CliText;
  readonly checkers?: readonly (CheckerName | CliText)[];
  readonly targets?: Readonly<Record<CliText, TargetMode>>;
  readonly concurrency?: ConcurrencySetting;
  readonly isolation?: IsolationMode;
  readonly params?: Readonly<Record<CliText, RawParameterBag>>;
}

/** Variant 1 (Raw): User-authored configuration passed to `defineConfig(...)`. */
export interface ChekrConfig {
  readonly concurrency?: ConcurrencySetting;
  readonly isolation?: IsolationMode;
  readonly cache?: FeatureFlag;
  readonly timeoutMs?: number;
  readonly targets: Readonly<Record<CliText, TargetDefinition>>;
  readonly checkers: Readonly<Record<CliText, CheckerRegistration>>;
  readonly profiles?: Readonly<Record<CliText, ProfileConfig>>;
  readonly invocations?: Readonly<Record<CliText, InvocationConfig>>;
}

/** Variant 2 (Patch): Optional CLI / programmatic overrides passed to `run(...)`. */
export interface RunOptionsPatch {
  readonly cwd?: CliText;
  readonly configPath?: CliText;
  readonly invocation?: InvocationName | CliText;
  readonly checkers?: readonly (CheckerName | CliText)[];
  readonly targets?: Readonly<Record<CliText, TargetMode>>;
  readonly params?: Readonly<Record<CliText, RawParameterBag>>;
  readonly failFast?: FeatureFlag;
  readonly grouping?: GroupingConfig;
  readonly format?: OutputFormat;
  readonly concurrency?: ConcurrencySetting;
  readonly isolation?: IsolationMode;
  readonly cache?: FeatureFlag;
  readonly timeoutMs?: number;
  readonly debug?: FeatureFlag;
  readonly includeSources?: FeatureFlag;
  readonly signal?: AbortSignal;
  readonly onProgress?: (checker: CheckerName | CliText, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
}

export interface FamilyTreeChildMeta {
  readonly name: CheckerName;
  readonly localName: CheckerName;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
}

export interface FamilyTreeMeta {
  readonly name: RootCheckerName;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly language: CheckerLanguage;
  readonly familyType?: FamilyType;
  readonly children: readonly FamilyTreeChildMeta[];
}

export interface OverrideProvenanceEntry {
  readonly specificity: OverrideSpecificity;
  readonly layer: CliText;
}

export type OverrideProvenanceMap = Readonly<Record<CliText, OverrideProvenanceEntry>>;

export interface OverrideContribution<TFields extends RawParameterBag = RawParameterBag> {
  readonly layer: CliText;
  readonly specificity: OverrideSpecificity;
  readonly kind?: "add" | "patch";
  readonly fields?: TFields | undefined;
  readonly allowUnknown?: FeatureFlag;
  readonly dropUnknownAsStale?: FeatureFlag;
}

export interface ComposedOverrides<TValues> {
  readonly values: Readonly<TValues>;
  readonly provenance: OverrideProvenanceMap;
  readonly warnings: readonly ChekrWarning[];
}

/** Variant 3 (Resolved): Fully validated, frozen execution plan circulating inside core. */
export interface ResolvedRunConfig {
  readonly checkers: readonly ResolvedCheckerEntry[];
  readonly executionUnits: readonly ExecutionUnit[];
  readonly familyTrees: readonly FamilyTreeMeta[];
  readonly targets: Readonly<Record<CliText, TargetMode>>;
  readonly params: Readonly<Record<CliText, ResolvedParameterBag>>;
  readonly failFast: FeatureFlag;
  readonly grouping: GroupingConfig;
  readonly format: OutputFormat;
  readonly concurrency: WorkerCount;
  readonly isolation: IsolationMode;
  readonly cache: FeatureFlag;
  readonly timeoutMs?: number;
  readonly invocation?: InvocationName;
  readonly warnings: readonly ChekrWarning[];
  readonly provenance: Readonly<Record<CliText, OverrideProvenanceMap>>;
}
