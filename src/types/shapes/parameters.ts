import type {
  CliText,
  DescriptionText,
  FeatureFlag,
  ParameterValue,
  ProgressCount,
} from "../brands/index.ts";

/** Discriminated union of parameter definitions — enables exact type inference per parameter. */
export interface StringParameterDefinition {
  readonly type: "string";
  readonly default?: CliText;
  readonly description?: DescriptionText | CliText;
  readonly validate?: (value: CliText) => void;
}

export interface NumberParameterDefinition {
  readonly type: "number";
  readonly default?: ProgressCount;
  readonly description?: DescriptionText | CliText;
  readonly validate?: (value: ProgressCount) => void;
}

export interface BooleanParameterDefinition {
  readonly type: "boolean";
  readonly default?: FeatureFlag;
  readonly description?: DescriptionText | CliText;
  readonly validate?: (value: FeatureFlag) => void;
}

export interface JsonParameterDefinition<TValue extends ParameterValue = ParameterValue> {
  readonly type: "json";
  readonly default?: TValue;
  readonly description?: DescriptionText | CliText;
  readonly validate?: (value: TValue) => void;
}

export type ParameterDefinition =
  | StringParameterDefinition
  | NumberParameterDefinition
  | BooleanParameterDefinition
  | JsonParameterDefinition;

export type ParameterDefinitionMap = Readonly<Record<CliText, ParameterDefinition>>;

/** Correlated type mapping: infers the exact runtime value type for a `ParameterDefinition`. */
export type InferParameterValue<TDef extends ParameterDefinition> =
  TDef extends StringParameterDefinition
    ? CliText
    : TDef extends NumberParameterDefinition
      ? ProgressCount
      : TDef extends BooleanParameterDefinition
        ? FeatureFlag
        : TDef extends JsonParameterDefinition<infer TJson>
          ? TJson
          : never;

/** Infers the fully typed `params` object passed into `prepare()` and `run()`. */
export type InferParameters<TDefs extends ParameterDefinitionMap | undefined> =
  TDefs extends ParameterDefinitionMap
    ? {
        readonly [K in keyof TDefs]: TDefs[K] extends { readonly default: infer _D }
          ? InferParameterValue<TDefs[K]>
          : InferParameterValue<TDefs[K]> | undefined;
      }
    : Readonly<Record<never, never>>;
