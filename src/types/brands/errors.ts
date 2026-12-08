import {
  type Brand,
  type NonEmptyString,
  type PlainNumber,
  type PlainString,
  toNonEmptyString,
  type UnknownInput,
} from "../primitives/index.ts";

export const ERROR_DOMAIN_PREFIXES = [
  "CLI",
  "CFG",
  "CTR",
  "OVR",
  "LDR",
  "TSL",
  "TGT",
  "RUN",
  "SUP",
  "CAC",
  "VIO",
] as const;
export type ErrorDomainPrefix = (typeof ERROR_DOMAIN_PREFIXES)[number];

/** Canonical error/warning code pattern `{DOMAIN_PREFIX}-{NNN}`. */
export type ErrorCode =
  | `${ErrorDomainPrefix}-${PlainNumber}`
  | (NonEmptyString & Brand<"ErrorCode">);

export const ERROR_ORIGINS = ["internal", "external"] as const;
export type ErrorOrigin = (typeof ERROR_ORIGINS)[number];

export const ERROR_CATEGORIES = [
  "usage",
  "config",
  "contract",
  "override",
  "loader",
  "target",
  "execution",
  "suppression",
  "cache",
  "violation",
  "internal",
  "diagnostic",
] as const;
export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export const EXIT_CODES = [0, 1, 2, 130] as const;
export type ExitCode = (typeof EXIT_CODES)[number];

/** Redacted message safe to display to users and AI agents. */
export type ExternalMessage = NonEmptyString & Brand<"ExternalMessage">;

/** Redacted technical message strictly gated behind `--debug` / `CHEKR_DEBUG=1`. */
export type InternalMessage = NonEmptyString & Brand<"InternalMessage">;

/** Actionable remediation guidance for humans and AI agents. */
export type FixMessage = NonEmptyString & Brand<"FixMessage">;

/** Nominal secret brand: can never be silently logged or stored in settings. */
export type SecretValue = PlainString & Brand<"SecretValue">;

const ERROR_CODE_REGEX = /^[A-Z]{2,8}-\d{3}$/;

export function isErrorCode(value: UnknownInput): value is ErrorCode {
  return typeof value === "string" && ERROR_CODE_REGEX.test(value);
}

export function toErrorCode(value: UnknownInput): ErrorCode {
  if (!isErrorCode(value)) {
    throw new TypeError(`Error code "${String(value)}" must match {DOMAIN_PREFIX}-{NNN}`);
  }
  return value;
}

export function toExternalMessage(value: UnknownInput): ExternalMessage {
  return toNonEmptyString(value, "externalMessage") as ExternalMessage;
}

export function toInternalMessage(value: UnknownInput): InternalMessage {
  return toNonEmptyString(value, "internalMessage") as InternalMessage;
}

export function toFixMessage(value: UnknownInput): FixMessage {
  return toNonEmptyString(value, "fixMessage") as FixMessage;
}
