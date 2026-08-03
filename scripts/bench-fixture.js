#!/usr/bin/env node
/**
 * Deterministic fixture generator for the CGC / Mesh benchmark.
 *
 * The fixture is shaped so that graph pruning is *lossless* on it, which is what
 * makes a violation-digest comparison across modes meaningful:
 *
 *   - Files are grouped into clusters. Every file in a cluster imports that
 *     cluster's hub module, so any two files in the same cluster are exactly two
 *     import hops apart and are therefore never pruned.
 *   - The two real duplicates live inside the same cluster, so no genuine
 *     violation can be hidden by pruning.
 *   - Files in different clusters share no import path and use disjoint tag
 *     vocabularies, so they are both graph-unrelated and structurally
 *     dissimilar. These are the pairs CGC is supposed to skip.
 *
 * @module scripts/bench-fixture
 */

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_SOURCE = join(REPO_ROOT, "examples", "check_code_duplication.js");
const SUPPORT_SOURCE = join(REPO_ROOT, "examples", "symphony-rules", "support");

/** Files per cluster. 4 keeps the intra-cluster pair count small next to the cross-cluster space. */
const CLUSTER_SIZE = 4;

/** Config file per mode. `cacheDir` is per-mode so modes cannot contaminate each other. */
export const CONFIG_VARIANTS = {
  "chekr.config.js": { cgc: false, cache: false, cacheDir: ".chekr-cache-baseline" },
  "chekr.cgc.config.js": { cgc: true, cache: false, cacheDir: ".chekr-cache-cgc" },
  "chekr.mesh.config.js": { cgc: false, cache: true, cacheDir: ".chekr-cache-mesh" },
  "chekr.cgc-mesh.config.js": { cgc: true, cache: true, cacheDir: ".chekr-cache-cgc-mesh" },
  "chekr.mesh-cold.config.js": { cgc: false, cache: true, cacheDir: ".chekr-cache-mesh-cold" },
};

/**
 * A tag vocabulary unique to each cluster, so clusters differ by name as well as
 * by shape. Note that structural similarity dominates the duplication score, so
 * distinct names alone do **not** prevent cross-cluster matches — see the recall
 * discussion in `scratch/benchmark_results.md`.
 *
 * @param {number} clusterIndex
 * @returns {string[]}
 */
function vocabularyFor(clusterIndex) {
  return ["box", "wrap", "head", "row", "text"].map((part) => `c${clusterIndex}-${part}`);
}


/**
 * Deterministic PRNG (mulberry32). Same seed ⇒ byte-identical fixture.
 * @param {number} seed
 * @returns {() => number}
 */
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {number} clusterIndex
 * @param {number} fileIndex
 * @param {number} rows row count for this cluster — unique across clusters
 * @returns {string} JSX component body
 */
function renderComponent(clusterIndex, fileIndex, rows) {
  const [root, wrap, head, body, inline] = vocabularyFor(clusterIndex);
  const depth = 2 + (clusterIndex % 3);

  const items = Array.from(
    { length: rows },
    (_, r) =>
      `\t\t\t\t\t<${body} className="cap${clusterIndex}-row-${r}">\n` +
      `\t\t\t\t\t\t<${inline}>Row ${r} of view ${fileIndex}</${inline}>\n` +
      `\t\t\t\t\t</${body}>`,
  ).join("\n");

  let markup =
    `\t\t\t\t<${wrap} className="cap${clusterIndex}-wrap">\n` +
    `\t\t\t\t\t<${head}>Cluster ${clusterIndex} panel</${head}>\n` +
    `${items}\n` +
    `\t\t\t\t</${wrap}>`;

  for (let d = 0; d < depth; d++) {
    markup = `\t\t\t<${root} className="cap${clusterIndex}-l${d}">\n${markup}\n\t\t\t</${root}>`;
  }

  return markup;
}

/**
 * @param {object} params
 * @param {number} params.clusterIndex
 * @param {number} params.fileIndex
 * @param {string} params.componentName
 * @param {string} params.markup
 * @returns {string}
 */
function renderFile({ clusterIndex, fileIndex, componentName, markup }) {
  return `import { formatLabel } from "./hub.js";

export function ${componentName}({ title, rows }) {
	const label = formatLabel(title ?? "cluster ${clusterIndex}");
	const total = Array.isArray(rows) ? rows.length : ${fileIndex};

	if (total < 0) {
		return null;
	}

	return (
${markup}
	);
}
`;
}

/** @param {number} clusterIndex */
function renderHub(clusterIndex) {
  return `export const CLUSTER_ID = "cap${clusterIndex}";

export function formatLabel(value) {
	return String(value).trim().toLowerCase();
}
`;
}

/**
 * One config per benchmark mode.
 *
 * Each mode gets its **own** `cacheDir`. With a shared cache, a cold-cache mode
 * wipes and repopulates the very cache a warm mode then replays, so results
 * depend on the order modes happened to run in.
 *
 * @param {object} params
 * @param {boolean} params.cgc
 * @param {boolean} params.cache
 * @param {string} params.cacheDir
 * @returns {string}
 */
function renderConfig({ cgc, cache, cacheDir }) {
  return `/** @type {import('chekr').ChekrConfig} */
export default {
  checksDir: "./.chekr/checks",
  include: ["**/*.{js,jsx,ts,tsx}"],
  bail: false,
  cache: ${cache},
  cacheDir: "${cacheDir}",
  parallel: false,
  reporter: "json",
  experimental: {
    codeGraph: { enabled: ${cgc} },
  },
  steps: [{ id: "check_code_duplication", step: 1, optimize: ${cache} }],
};
`;
}

/**
 * The check under test is `examples/check_code_duplication.js`. It is copied
 * verbatim except for its bare `@chekr/*` specifiers, which are rewritten to
 * this repo's sources — the fixture lives outside the workspace, so those
 * package names do not resolve there. Copying rather than re-implementing keeps
 * a single source of truth for the check logic.
 *
 * @param {string} checksDir
 */
function writeCheck(checksDir) {
  const cliSrc = join(REPO_ROOT, "packages", "cli", "src").replace(/\\/g, "/");
  const source = readFileSync(CHECK_SOURCE, "utf8")
    .replace('"@chekr/cli/mesh"', `"file:///${cliSrc}/lib/utils/mesh-optimizer.js"`)
    .replace('"@chekr/cli/graph-pruner"', `"file:///${cliSrc}/lib/utils/graph-pruner.js"`)
    .replace(/"@chekr\/utils"/g, `"file:///${cliSrc}/lib/utils/index.js"`);

  if (source.includes("@chekr/")) {
    throw new Error("bench-fixture: unrewritten @chekr/* specifier in the copied check");
  }
  writeFileSync(join(checksDir, "check_code_duplication.js"), source);
}

/**
 * Generate the fixture. Existing content at `dir` is removed first.
 *
 * @param {object} params
 * @param {string} params.dir target directory
 * @param {number} [params.files] number of component files (rounded up to whole clusters)
 * @param {number} [params.seed]
 * @returns {{ dir: string, files: number, clusters: number, duplicatePairs: number }}
 */
export function generateFixture({ dir, files = 80, seed = 20260803 }) {
  const target = resolve(dir);
  rmSync(target, { recursive: true, force: true });

  const clusters = Math.max(2, Math.ceil(files / CLUSTER_SIZE));
  const random = createRandom(seed);

  mkdirSync(join(target, ".chekr", "checks"), { recursive: true });
  cpSync(SUPPORT_SOURCE, join(target, "support"), { recursive: true });
  writeCheck(join(target, ".chekr", "checks"));

  writeFileSync(
    join(target, "package.json"),
    `${JSON.stringify({ name: "chekr-bench-fixture", private: true, type: "module" }, null, 2)}\n`,
  );
  for (const [name, options] of Object.entries(CONFIG_VARIANTS)) {
    writeFileSync(join(target, name), renderConfig(options));
  }

  let written = 0;
  for (let c = 0; c < clusters; c++) {
    const clusterDir = join(target, "capabilities", `cap${c}`);
    mkdirSync(clusterDir, { recursive: true });
    writeFileSync(join(clusterDir, "hub.js"), renderHub(c));

    // File 0 and file 1 share one markup body — the fixture's exact duplicates.
    const baseRows = 3 + Math.floor(random() * 3);
    const duplicateMarkup = renderComponent(c, 0, baseRows);

    for (let f = 0; f < CLUSTER_SIZE; f++) {
      const markup = f < 2 ? duplicateMarkup : renderComponent(c, f, baseRows + f);
      writeFileSync(
        join(clusterDir, `View${f}.jsx`),
        renderFile({
          clusterIndex: c,
          fileIndex: f,
          componentName: `Cap${c}View${f}`,
          markup,
        }),
      );
      written++;
    }
  }

  return { dir: target, files: written, clusters, duplicatePairs: clusters };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const args = new Map(
    process.argv.slice(2).map((a) => {
      const [k, v = "true"] = a.replace(/^--/, "").split("=");
      return [k, v];
    }),
  );
  const result = generateFixture({
    dir: args.get("dir") ?? join(REPO_ROOT, "scratch", "bench-fixture"),
    files: Number(args.get("files") ?? 80),
    seed: Number(args.get("seed") ?? 20260803),
  });
  console.log(
    `Fixture: ${result.files} files in ${result.clusters} clusters ` +
      `(${result.duplicatePairs} true duplicate pairs) → ${result.dir}`,
  );
}
