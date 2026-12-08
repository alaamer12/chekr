import type {
  FiniteNumber,
  JsonObject,
  JsonValue,
  NonEmptyString,
  OpaqueRecord,
  PlainBoolean,
  PlainString,
  ReadonlyOpaqueRecord,
  UnknownInput,
} from "../primitives/index.ts";

/** Named domain boolean for configuration and result flags. */
export type FeatureFlag = PlainBoolean;

/** Raw UTF-8 text content of a present file snapshot. */
export type FileText = PlainString;

/** Human-readable message text on an issue or diagnostic. */
export type MessageText = NonEmptyString;

/** Stack trace text captured only for `--debug` diagnostics. */
export type StackTraceText = PlainString;

/** Named parameter value (runtime-coerced primitive or acyclic JSON). */
export type ParameterValue = PlainString | FiniteNumber | PlainBoolean | JsonValue;

/** Named opaque bag for raw unvalidated parameter layers. */
export type RawParameterBag = ReadonlyOpaqueRecord;

/** Named immutable bag for validated resolved checker parameters. */
export type ResolvedParameterBag = Readonly<Record<PlainString, ParameterValue>>;

/** Named immutable metadata bag attached to issues, occurrences, or diagnostics. */
export type MetadataBag = JsonObject;

/** Named immutable metrics bag returned in checker `stats`. */
export type StatsBag = JsonObject;

/** Named redacted error context bag. */
export type ErrorContextBag = ReadonlyOpaqueRecord;

/** Named opaque prepared state produced by `prepare()` and released in `dispose()`. */
export type PreparedState = UnknownInput;

/** Named untrusted boundary input passed into boundary parsers. */
export type BoundaryInput = UnknownInput;

/** Named mutable working record for internal builders. */
export type MutableRecord = OpaqueRecord;

/** Gitignore configuration: disabled, default `.gitignore` (`true`), or custom path. */
export type GitignoreSetting = PlainBoolean | PlainString;

/** Progress phase label reported by a checker (e.g. `"scan"`, `"compare"`, `"resolve"`). */
export type ProgressPhase = PlainString;

/** Progress counter value (`completed` / `total`). */
export type ProgressCount = FiniteNumber;

/** Raw CLI argument string or stream output chunk. */
export type CliText = PlainString;

/** Causal chain entry string produced by `flattenCauseChain`. */
export type CauseChainEntry = PlainString;
