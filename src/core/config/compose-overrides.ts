import {
  containsSecretPattern,
  duplicateContributionError,
  isSensitiveKey,
  overrideCollisionError,
  secretInSettingsError,
  staleOverrideWarning,
  unknownOverrideFieldError,
} from "../../errors/index.ts";
import {
  type ChekrWarning,
  type ComposedOverrides,
  OVERRIDE_SCOPES,
  OVERRIDE_SPECIFICITY,
  type OverrideContribution,
  type OverrideProvenanceEntry,
  type OverrideSpecificity,
  type ParameterDefinitionMap,
  type RawParameterBag,
} from "../../types/index.ts";

export { OVERRIDE_SCOPES, OVERRIDE_SPECIFICITY };

function hasOwn(value: object, key: string): boolean {
  return Object.hasOwn(value, key);
}

export function deepFreeze<TValue>(value: TValue, seen: Set<object> = new Set()): Readonly<TValue> {
  if (value === null || typeof value !== "object") return value;
  const obj = value as unknown as object;
  if (seen.has(obj)) return value;
  seen.add(obj);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item, seen);
  } else {
    for (const key of Object.keys(obj)) {
      deepFreeze((obj as Record<string, unknown>)[key], seen);
    }
  }
  return Object.freeze(value);
}

function assertNoSecretLeak(
  scope: string,
  key: string,
  value: unknown,
  layerName: string,
  visited: Set<object> = new Set(),
): void {
  if (isSensitiveKey(key)) {
    throw secretInSettingsError(scope, key, layerName);
  }
  if (typeof value === "string" && containsSecretPattern(value)) {
    throw secretInSettingsError(scope, key, layerName);
  }
  if (value !== null && typeof value === "object" && !visited.has(value)) {
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) assertNoSecretLeak(scope, key, item, layerName, visited);
    } else {
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        assertNoSecretLeak(scope, `${key}.${nestedKey}`, nestedValue, layerName, visited);
      }
    }
  }
}

interface FieldOwner {
  readonly specificity: OverrideSpecificity;
  readonly layer: string;
  readonly kind: "add" | "patch";
}

export interface ComposeOverridesInput<TValues extends Record<string, unknown>> {
  readonly scope: string;
  readonly allowedKeys?: ReadonlySet<string>;
  readonly base?: TValues;
  readonly contributions?: readonly (OverrideContribution | undefined)[];
}

export function composeLayeredOverrides<TValues extends Record<string, unknown>>(
  input: ComposeOverridesInput<TValues>,
): ComposedOverrides<TValues> {
  const { scope, allowedKeys, base = {} as TValues, contributions = [] } = input;
  const result: Record<string, unknown> = { ...base };
  const ownerByField = new Map<string, FieldOwner>();
  const provenance: Record<string, OverrideProvenanceEntry> = {};
  const warnings: ChekrWarning[] = [];

  for (const key of Object.keys(base)) {
    if (base[key] !== undefined) {
      ownerByField.set(key, {
        specificity: OVERRIDE_SPECIFICITY.DEFAULT,
        layer: "default",
        kind: "add",
      });
      provenance[key] = { specificity: OVERRIDE_SPECIFICITY.DEFAULT, layer: "default" };
    }
  }

  const ordered = contributions
    .filter(
      (entry): entry is OverrideContribution =>
        entry !== undefined && entry.fields !== undefined && Object.keys(entry.fields).length > 0,
    )
    .map((entry, idx) => ({ entry, idx }))
    .sort((left, right) => {
      if (left.entry.specificity !== right.entry.specificity) {
        return left.entry.specificity - right.entry.specificity;
      }
      if (left.entry.layer < right.entry.layer) return -1;
      if (left.entry.layer > right.entry.layer) return 1;
      return left.idx - right.idx;
    });

  for (const { entry: contribution } of ordered) {
    const kind = contribution.kind ?? "patch";
    const fields = contribution.fields;
    if (fields === undefined) continue;

    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) continue;

      if (allowedKeys !== undefined && !allowedKeys.has(field)) {
        if (contribution.dropUnknownAsStale === true) {
          warnings.push(staleOverrideWarning(scope, field, contribution.layer));
          continue;
        }
        if (contribution.allowUnknown !== true) {
          throw unknownOverrideFieldError(scope, field, contribution.layer);
        }
      }

      assertNoSecretLeak(scope, field, value, contribution.layer);

      const existingOwner = ownerByField.get(field);
      if (existingOwner !== undefined && existingOwner.specificity === contribution.specificity) {
        if (kind === "add" && existingOwner.kind === "add") {
          throw duplicateContributionError(
            `${scope}.${field}`,
            contribution.specificity,
            existingOwner.layer,
            contribution.layer,
          );
        }
        throw overrideCollisionError(
          scope,
          field,
          contribution.specificity,
          existingOwner.layer,
          contribution.layer,
        );
      }

      result[field] = value;
      ownerByField.set(field, {
        specificity: contribution.specificity,
        layer: contribution.layer,
        kind,
      });
      provenance[field] = {
        specificity: contribution.specificity,
        layer: contribution.layer,
      };
    }
  }

  return {
    values: deepFreeze(result as TValues),
    provenance: deepFreeze(provenance),
    warnings,
  };
}

export function scopeParentLayerToChild(
  parentLayer: RawParameterBag | undefined,
  childParameterDefs: ParameterDefinitionMap | undefined,
): RawParameterBag | undefined {
  if (parentLayer === undefined || childParameterDefs === undefined) return undefined;
  const scoped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parentLayer)) {
    if (hasOwn(childParameterDefs, key) && value !== undefined) {
      scoped[key] = value;
    }
  }
  return Object.keys(scoped).length > 0 ? scoped : undefined;
}
