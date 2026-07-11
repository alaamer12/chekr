/**
 * Zod runtime schema mirroring `chekr.config.d.ts` (dev validation only).
 */

import { z } from "zod";

const checkId = z
  .string()
  .regex(/^check_[a-z][a-z0-9_]*$/, "must be check_<snake_case>");

const fixId = z
  .string()
  .regex(/^fix_[a-z][a-z0-9_]*$/, "must be fix_<snake_case>");

const pathLike = z.string().min(1);
const globPattern = z.string().min(1);
const fileExtension = z.string().regex(/^\./, "must start with a dot");
const positiveInt = z.number().int().positive();
const ignoreMarker = z.string().min(1);

/** @type {import("zod").ZodTypeAny} */
const subCheckerConfigSchema = z.lazy(() => z.object({
  id: checkId,
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
  include: z.array(globPattern).optional(),
  exclude: z.array(globPattern).optional(),
  gitignore: pathLike.nullable().optional(),
  extensions: z.array(fileExtension).optional(),
  scope: z.array(pathLike).optional(),
  ignoreMarker: ignoreMarker.optional(),
  bail: z.boolean().optional(),
  concurrency: positiveInt.optional(),
  options: z.record(z.unknown()).optional(),
  parallel_family: z.boolean().optional(),
  subCheckers: z.array(subCheckerConfigSchema).optional(),
}));

export const stepConfigSchema = z.object({
  id: checkId,
  name: z.string().min(1).optional(),
  step: positiveInt.optional(),
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  include: z.array(globPattern).optional(),
  exclude: z.array(globPattern).optional(),
  gitignore: pathLike.nullable().optional(),
  extensions: z.array(fileExtension).optional(),
  scope: z.array(pathLike).optional(),
  ignoreMarker: ignoreMarker.optional(),
  bail: z.boolean().optional(),
  concurrency: positiveInt.optional(),
  options: z.record(z.unknown()).optional(),
  parallel_family: z.boolean().optional(),
  subCheckers: z.array(subCheckerConfigSchema).optional(),
});

export const chekrConfigSchema = z.object({
  checksDir: pathLike.optional(),
  fixesDir: pathLike.optional(),
  include: z.array(globPattern).optional(),
  exclude: z.array(globPattern).optional(),
  gitignore: pathLike.nullable().optional(),
  scanPath: pathLike.optional(),
  scanMode: z.enum(["full", "changed", "staged"]).optional(),
  bail: z.boolean().optional(),
  parallel: z.boolean().optional(),
  concurrency: positiveInt.optional(),
  ignoreMarker: ignoreMarker.optional(),
  reporter: z.enum(["default", "json", "compact"]).optional(),
  reportFile: pathLike.nullable().optional(),
  verbose: z.boolean().optional(),
  cache: z.boolean().optional(),
  cacheDir: pathLike.optional(),
  cgc: z.object({
    persistDir: pathLike.optional(),
    autoIndex: z.boolean().optional(),
    staleThresholdMs: z.number().optional(),
    include: z.array(globPattern).optional(),
    exclude: z.array(globPattern).optional(),
  }).optional(),
  analysis: z.object({
    retention: z.object({
      maxDays: z.number().optional(),
      maxRecords: z.number().optional(),
    }).optional(),
    keepAggregates: z.boolean().optional(),
  }).optional(),
  marketplace: z.object({
    repository: z.string().optional(),
    branch: z.string().optional(),
    publish: z.record(z.object({
      name: z.string(),
      description: z.string(),
      version: z.string(),
    })).optional(),
  }).optional(),
  steps: z.array(stepConfigSchema).optional(),
});

export const cliConfigPatchSchema = z.object({
  configPath: pathLike.optional(),
  scanMode: z.enum(["full", "changed", "staged"]).optional(),
  bail: z.boolean().optional(),
  cache: z.boolean().optional(),
  parallel: z.boolean().optional(),
  concurrency: positiveInt.optional(),
  reporter: z.enum(["default", "json", "compact"]).optional(),
  reportFile: pathLike.nullable().optional(),
  verbose: z.boolean().optional(),
  ignoreMarker: ignoreMarker.optional(),
  gitignore: pathLike.nullable().optional(),
  checksDir: pathLike.optional(),
  fixesDir: pathLike.optional(),
  scanPath: pathLike.optional(),
  include: z.array(globPattern).optional(),
  exclude: z.array(globPattern).optional(),
  skip: z.array(z.union([checkId, z.string().min(1), positiveInt])).optional(),
  only: z.array(z.union([checkId, z.string().min(1), positiveInt])).optional(),
  stepOrder: z.array(z.union([checkId, z.string().min(1), positiveInt])).optional(),
  disable: z.array(z.union([checkId, z.string().min(1), positiveInt])).optional(),
  enable: z.array(z.union([checkId, z.string().min(1), positiveInt])).optional(),
  stepConfigs: z.record(z.record(z.unknown())).optional(),
  cwd: pathLike.optional(),
  loadFileConfig: z.boolean().optional(),
  pass: z.boolean().optional(),
  keepOn: z.boolean().optional(),
  full: z.boolean().optional(),
  status: z.boolean().optional(),
  reset: z.boolean().optional(),
  json: z.boolean().optional(),
});

/** @typedef {z.infer<typeof chekrConfigSchema>} ChekrConfigInput */
/** @typedef {z.infer<typeof stepConfigSchema>} StepConfigInput */

export { checkId, fixId, pathLike, globPattern, subCheckerConfigSchema };
