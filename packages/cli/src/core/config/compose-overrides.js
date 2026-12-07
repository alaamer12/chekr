import {
  containsSecretPattern,
  duplicateContributionError,
  isSensitiveKey,
  overrideCollisionError,
  secretInSettingsError,
  staleOverrideWarning,
  unknownOverrideFieldError,
} from "../../errors/index.js";

export const OVERRIDE_SPECIFICITY = Object.freeze({
  DEFAULT: 0,
  ROOT_CONFIG: 1,
  CHILD_REGISTRATION: 2,
  PROFILE: 3,
  INVOCATION: 4,
  CLI: 5,
  TIE_BREAKER: 6,
});

export const OVERRIDE_SCOPES = Object.freeze({
  GLOBAL: "global",
  PROFILE: "profile",
  INVOCATION: "invocation",
  CHECKER: "checker",
  CHILD: "child",
});

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

export function deepFreeze(value, seen = new Set()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item, seen);
  } else {
    for (const key of Object.keys(value)) {
      deepFreeze(value[key], seen);
    }
  }
  return Object.freeze(value);
}

function assertNoSecretLeak(scope, key, value, layerName, visited = new Set()) {
  if (isSensitiveKey(key)) {
    throw secretInSettingsError(scope, key, layerName);
  }
  if (typeof value === "string" && containsSecretPattern(value)) {
    throw secretInSettingsError(scope, key, layerName);
  }
  if (value && typeof value === "object" && !visited.has(value)) {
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

export function composeLayeredOverrides({
  scope,
  allowedKeys,
  base = {},
  contributions = [],
}) {
  const result = { ...base };
  const ownerByField = new Map();
  const provenance = {};
  const warnings = [];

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
    .filter((entry) => entry && entry.fields && Object.keys(entry.fields).length > 0)
    .map((entry, idx) => ({ ...entry, _idx: idx }))
    .sort((left, right) => {
      if (left.specificity !== right.specificity) return left.specificity - right.specificity;
      if (left.layer < right.layer) return -1;
      if (left.layer > right.layer) return 1;
      return left._idx - right._idx;
    });

  for (const contribution of ordered) {
    const kind = contribution.kind ?? "patch";
    for (const [field, value] of Object.entries(contribution.fields)) {
      if (value === undefined) continue;

      if (allowedKeys && !allowedKeys.has(field)) {
        if (contribution.dropUnknownAsStale) {
          warnings.push(staleOverrideWarning(scope, field, contribution.layer));
          continue;
        }
        if (!contribution.allowUnknown) {
          throw unknownOverrideFieldError(scope, field, contribution.layer);
        }
      }

      assertNoSecretLeak(scope, field, value, contribution.layer);

      const existingOwner = ownerByField.get(field);
      if (existingOwner && existingOwner.specificity === contribution.specificity) {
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
    values: deepFreeze(result),
    provenance: deepFreeze(provenance),
    warnings,
  };
}

export function scopeParentLayerToChild(parentLayer, childParameterDefs) {
  if (!parentLayer || !childParameterDefs) return undefined;
  const scoped = {};
  for (const [key, value] of Object.entries(parentLayer)) {
    if (hasOwn(childParameterDefs, key) && value !== undefined) {
      scoped[key] = value;
    }
  }
  return Object.keys(scoped).length > 0 ? scoped : undefined;
}
