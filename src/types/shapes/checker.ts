import type {
  AbsolutePath,
  CacheKey,
  CanonicalIssueId,
  CheckerLanguage,
  CheckerName,
  CheckerScope,
  ColumnNumber,
  ContentHash,
  DescriptionText,
  DocstringText,
  ExplicitIssueId,
  FamilyType,
  FeatureFlag,
  FileText,
  FixStrategy,
  IsolationMode,
  LineNumber,
  MessageText,
  MetadataBag,
  ModuleSpecifier,
  PreparedState,
  ProgressCount,
  ProgressPhase,
  RelativePosixPath,
  ResolvedParameterBag,
  RootCheckerName,
  RuleName,
  Severity,
  SnippetText,
  SourceHash,
  StatsBag,
  SuppressWhen,
  TargetName,
} from "../brands/index.ts";
import type { InferParameters, ParameterDefinitionMap } from "./parameters.ts";

/** Tagged union for file snapshots — makes impossible states (e.g. `present` with `text: null`) unrepresentable. */
export interface PresentFileSnapshot {
  readonly path: RelativePosixPath;
  readonly text: FileText;
  readonly status: "present";
  readonly changed: FeatureFlag;
  readonly contentHash: ContentHash;
}

export interface DeletedFileSnapshot {
  readonly path: RelativePosixPath;
  readonly text: null;
  readonly status: "deleted";
  readonly changed: FeatureFlag;
  readonly contentHash: null;
}

export interface UnreadableFileSnapshot {
  readonly path: RelativePosixPath;
  readonly text: null;
  readonly status: "unreadable";
  readonly changed: FeatureFlag;
  readonly contentHash: null;
}

export type FileSnapshot = PresentFileSnapshot | DeletedFileSnapshot | UnreadableFileSnapshot;

export interface ProgressUpdate {
  readonly phase: ProgressPhase;
  readonly completed: ProgressCount;
  readonly total: ProgressCount;
}

export interface RunMemory {
  memo<TValue>(key: string, compute: () => TValue): TValue;
  memoAsync<TValue>(key: string, compute: () => Promise<TValue>): Promise<TValue>;
  getLines(file: FileSnapshot): readonly string[];
}

export interface CheckerCache {
  get<TValue = PreparedState>(key: CacheKey | FileText): Promise<TValue | undefined>;
  set(key: CacheKey | FileText, value: PreparedState): Promise<void>;
  getMany?<TValue = PreparedState>(
    keys: readonly (CacheKey | FileText)[],
  ): Promise<ReadonlyMap<string, TValue>>;
  setMany?(entries: ReadonlyArray<readonly [CacheKey | FileText, PreparedState]>): Promise<void>;
}

export interface CheckerPrepareInput<TParams extends ResolvedParameterBag = ResolvedParameterBag> {
  readonly cwd: AbsolutePath;
  readonly files: readonly FileSnapshot[];
  readonly params: TParams;
  readonly signal: AbortSignal;
  readonly progress: (update: ProgressUpdate) => void;
  readonly cache: CheckerCache;
  readonly memory?: RunMemory;
}

export interface CheckerRunInput<
  TParams extends ResolvedParameterBag = ResolvedParameterBag,
  TPrepared = PreparedState,
> extends CheckerPrepareInput<TParams> {
  readonly prepared: TPrepared;
  readonly parentPrepared?: PreparedState;
}

export interface Occurrence {
  readonly file: RelativePosixPath | FileText;
  readonly line?: LineNumber;
  readonly column?: ColumnNumber;
  readonly endLine?: LineNumber;
  readonly endColumn?: ColumnNumber;
  readonly role?: SnippetText;
  readonly functionName?: SnippetText;
  readonly snippet?: SnippetText;
  readonly metadata?: MetadataBag;
}

export interface LogicalIssue {
  readonly issueId?: ExplicitIssueId | FileText;
  readonly rule: RuleName | FileText;
  readonly message: MessageText | FileText;
  readonly severity: Severity;
  readonly fixStrategy?: FixStrategy | FileText;
  readonly suppressWhen?: SuppressWhen;
  readonly occurrences: readonly Occurrence[];
  readonly metadata?: MetadataBag;
}

export interface CanonicalIssue {
  readonly id: CanonicalIssueId;
  readonly checker: CheckerName;
  readonly issueId?: ExplicitIssueId;
  readonly rule: RuleName;
  readonly message: MessageText;
  readonly severity: Severity;
  readonly fixStrategy?: FixStrategy;
  readonly suppressWhen?: SuppressWhen;
  readonly occurrences: readonly Occurrence[];
  readonly metadata?: MetadataBag;
}

export interface Diagnostic {
  readonly code?: MessageText | FileText;
  readonly message: MessageText | FileText;
  readonly file?: RelativePosixPath | FileText;
  readonly line?: LineNumber;
  readonly checker?: CheckerName;
  readonly origin?: "internal" | "external";
  readonly severity?: Severity;
  readonly category?: FileText;
  readonly externalMessage?: FileText;
  readonly fixMessage?: FileText;
  readonly metadata?: MetadataBag;
}

export interface RawCheckerResult {
  readonly issues: readonly LogicalIssue[];
  readonly diagnostics?: readonly Diagnostic[];
  readonly stats?: StatsBag;
}

export interface NormalizedCheckerResult {
  readonly issues: readonly CanonicalIssue[];
  readonly diagnostics: readonly Diagnostic[];
  readonly stats: StatsBag;
}

export type CheckerChildrenMap = Readonly<Record<FileText, AnyCheckerDescriptor>>;
export type CheckerChildren = readonly AnyCheckerDescriptor[] | CheckerChildrenMap;

/**
 * Strongly typed checker descriptor with full parameter and `prepared` state inference.
 */
export interface CheckerDescriptor<
  TDefs extends ParameterDefinitionMap | undefined = ParameterDefinitionMap | undefined,
  TPrepared = PreparedState,
> {
  readonly name: CheckerName | FileText;
  readonly description: DescriptionText | FileText;
  readonly doc?: DocstringText | FileText;
  readonly parameters?: TDefs;
  readonly children?: CheckerChildren;
  readonly familyType?: FamilyType;
  readonly isolation?: IsolationMode;
  readonly scope?: CheckerScope;
  readonly cache?: FeatureFlag;
  readonly prepare?: (
    input: CheckerPrepareInput<InferParameters<TDefs> & ResolvedParameterBag>,
  ) => TPrepared | Promise<TPrepared>;
  readonly run?: (
    input: CheckerRunInput<InferParameters<TDefs> & ResolvedParameterBag, TPrepared>,
  ) => RawCheckerResult | Promise<RawCheckerResult>;
  readonly dispose?: (prepared: TPrepared) => void | Promise<void>;
}

export type AnyCheckerDescriptor = CheckerDescriptor<
  ParameterDefinitionMap | undefined,
  PreparedState
>;

export interface CheckerTreeNode {
  readonly name: CheckerName;
  readonly localName: CheckerName;
  readonly parent?: CheckerName;
  readonly description: DescriptionText;
  readonly doc?: DocstringText;
  readonly familyType?: FamilyType;
  readonly isolation?: IsolationMode;
  readonly scope?: CheckerScope;
  readonly cache?: FeatureFlag;
  readonly definition: AnyCheckerDescriptor;
  readonly children: readonly CheckerTreeNode[];
}

export interface LoadedChecker {
  readonly definition: AnyCheckerDescriptor;
  readonly doc?: DocstringText;
  readonly tree: CheckerTreeNode;
  readonly sourceHash: SourceHash;
  readonly language: CheckerLanguage;
  readonly compiledHref?: string;
}

export interface ResolvedCheckerEntry {
  readonly name: CheckerName;
  readonly localName: CheckerName;
  readonly parent?: RootCheckerName;
  readonly familyType?: FamilyType;
  readonly module: ModuleSpecifier;
  readonly language: CheckerLanguage;
  readonly target: TargetName;
  readonly isolation: IsolationMode;
  readonly params: ResolvedParameterBag;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly childPath: readonly CheckerName[];
  readonly scope?: CheckerScope;
  readonly cache?: FeatureFlag;
  readonly compiledHref?: string;
  readonly definition: AnyCheckerDescriptor;
  readonly sourceHash: SourceHash;
}

/** Tagged union of compiled execution units sent to the parallel worker/process pool. */
export interface SingleExecutionUnit {
  readonly kind: "single";
  readonly name: CheckerName;
  readonly rootName: RootCheckerName;
  readonly parent?: RootCheckerName;
  readonly familyType?: FamilyType;
  readonly module: ModuleSpecifier;
  readonly language: CheckerLanguage;
  readonly target: TargetName;
  readonly isolation: IsolationMode;
  readonly params: ResolvedParameterBag;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly childPath: readonly CheckerName[];
  readonly sourceHash: SourceHash;
  readonly scope?: CheckerScope;
  readonly cache?: FeatureFlag;
  readonly compiledHref?: string;
}

export interface RelationshipChildUnit {
  readonly name: CheckerName;
  readonly localName: CheckerName;
  readonly parent: RootCheckerName;
  readonly familyType: "relationship";
  readonly module: ModuleSpecifier;
  readonly language: CheckerLanguage;
  readonly target: TargetName;
  readonly isolation: IsolationMode;
  readonly params: ResolvedParameterBag;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly childPath: readonly CheckerName[];
  readonly sourceHash: SourceHash;
  readonly scope?: CheckerScope;
  readonly cache?: FeatureFlag;
}

export interface RelationshipExecutionUnit {
  readonly kind: "relationship";
  readonly name: RootCheckerName;
  readonly rootName: RootCheckerName;
  readonly familyType: "relationship";
  readonly module: ModuleSpecifier;
  readonly language: CheckerLanguage;
  readonly target: TargetName;
  readonly isolation: IsolationMode;
  readonly parentParams: ResolvedParameterBag;
  readonly runParent: FeatureFlag;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly sourceHash: SourceHash;
  readonly cache?: FeatureFlag;
  readonly compiledHref?: string;
  readonly children: readonly RelationshipChildUnit[];
}

export type ExecutionUnit = SingleExecutionUnit | RelationshipExecutionUnit;
