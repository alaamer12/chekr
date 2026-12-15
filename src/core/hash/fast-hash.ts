import { createHash } from "node:crypto";

export type FastHashBackend = "bun-xxhash64" | "node-rs-xxhash" | "xxhash-wasm" | "node-sha256";

interface HashDriver {
  readonly backend: FastHashBackend;
  hashBuffer(data: Uint8Array): string;
  hashString(value: string): string;
}

const sha256Driver: HashDriver = {
  backend: "node-sha256",
  hashBuffer(data: Uint8Array): string {
    return createHash("sha256").update(data).digest("hex");
  },
  hashString(value: string): string {
    return createHash("sha256").update(value, "utf8").digest("hex");
  },
};

function detectBunDriver(): HashDriver | undefined {
  const globalRecord = globalThis as Readonly<Record<string, unknown>>;
  const bunObj = globalRecord["Bun"] as
    | {
        readonly hash?: {
          readonly xxHash64?: (input: Uint8Array | string) => bigint;
        };
      }
    | undefined;
  const xxHash64 = bunObj?.hash?.xxHash64;
  if (typeof xxHash64 !== "function") return undefined;

  return {
    backend: "bun-xxhash64",
    hashBuffer(data: Uint8Array): string {
      return xxHash64(data).toString(16).padStart(16, "0");
    },
    hashString(value: string): string {
      return xxHash64(value).toString(16).padStart(16, "0");
    },
  };
}

let activeDriver: HashDriver = detectBunDriver() ?? sha256Driver;
let initPromise: Promise<FastHashBackend> | undefined;

/**
 * Lazily initialize the fastest available xxHash64 implementation on this runtime:
 * 1. `Bun.hash.xxHash64` (built-in native on Bun)
 * 2. `@node-rs/xxhash` (native Rust binding on Node.js, if installed)
 * 3. `xxhash-wasm` (WebAssembly xxHash64 on Node.js, if installed)
 * 4. `node:crypto` SHA-256 fallback (guaranteed zero-dependency reliability)
 */
export function initFastHash(): Promise<FastHashBackend> {
  if (initPromise !== undefined) return initPromise;
  if (activeDriver.backend === "bun-xxhash64") {
    initPromise = Promise.resolve(activeDriver.backend);
    return initPromise;
  }

  initPromise = (async (): Promise<FastHashBackend> => {
    try {
      const modName = "@node-rs/xxhash";
      const mod = (await import(modName)) as {
        readonly xxh3?: { readonly xxh64?: (input: Uint8Array | string) => bigint };
        readonly xxh64?: (input: Uint8Array | string) => bigint;
      };
      const fn = mod.xxh3?.xxh64 ?? mod.xxh64;
      if (typeof fn === "function") {
        activeDriver = {
          backend: "node-rs-xxhash",
          hashBuffer(data: Uint8Array): string {
            return fn(data).toString(16).padStart(16, "0");
          },
          hashString(value: string): string {
            return fn(value).toString(16).padStart(16, "0");
          },
        };
        return activeDriver.backend;
      }
    } catch {
      // Optional native accelerator not installed.
    }

    try {
      const wasmModName = "xxhash-wasm";
      const wasmFactory = (await import(wasmModName)) as {
        readonly default?: () => Promise<{
          readonly h64ToString?: (input: string) => string;
          readonly h64Raw?: (input: Uint8Array) => bigint;
        }>;
      };
      if (typeof wasmFactory.default === "function") {
        const instance = await wasmFactory.default();
        if (
          typeof instance.h64Raw === "function" &&
          typeof instance.h64ToString === "function"
        ) {
          const h64Raw = instance.h64Raw;
          const h64ToString = instance.h64ToString;
          activeDriver = {
            backend: "xxhash-wasm",
            hashBuffer(data: Uint8Array): string {
              return h64Raw(data).toString(16).padStart(16, "0");
            },
            hashString(value: string): string {
              return h64ToString(value);
            },
          };
          return activeDriver.backend;
        }
      }
    } catch {
      // Optional wasm accelerator not installed.
    }

    return activeDriver.backend;
  })();

  return initPromise;
}

export function fastHashBackendName(): FastHashBackend {
  return activeDriver.backend;
}

export function hashBuffer(data: Uint8Array): string {
  return activeDriver.hashBuffer(data);
}

export function hashString(value: string): string {
  return activeDriver.hashString(value);
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
