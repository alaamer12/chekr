import {
  type Brand,
  type NonEmptyString,
  type PlainString,
  toNonEmptyString,
  type UnknownInput,
} from "../primitives/index.ts";

/** Absolute filesystem path (e.g. resolved `cwd` or entry file). */
export type AbsolutePath = NonEmptyString & Brand<"AbsolutePath">;

/** Root-relative normalized POSIX file path (`src/foo/bar.ts`, never escaping root). */
export type RelativePosixPath = NonEmptyString & Brand<"RelativePosixPath">;

/** Relative or absolute checker module specifier registered in config. */
export type ModuleSpecifier = NonEmptyString & Brand<"ModuleSpecifier">;

/** Glob pattern string (`*`, `**`, `?`, `{a,b}`). */
export type GlobPattern = PlainString & Brand<"GlobPattern">;

/** Inline suppression comment marker (default `"@chekr-ignore"`). */
export type IgnoreMarker = NonEmptyString & Brand<"IgnoreMarker">;

export function toAbsolutePath(value: UnknownInput, label = "Absolute path"): AbsolutePath {
  return toNonEmptyString(value, label) as AbsolutePath;
}

export function toRelativePosixPath(
  value: UnknownInput,
  label = "Relative path",
): RelativePosixPath {
  return toNonEmptyString(value, label) as RelativePosixPath;
}

export function toModuleSpecifier(value: UnknownInput, label = "module"): ModuleSpecifier {
  return toNonEmptyString(value, label) as ModuleSpecifier;
}

export function toIgnoreMarker(value: UnknownInput, label = "ignoreMarker"): IgnoreMarker {
  return toNonEmptyString(value, label) as IgnoreMarker;
}
