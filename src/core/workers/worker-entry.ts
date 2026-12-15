import { parentPort, workerData } from "node:worker_threads";
import { type FileSnapshot, toWorkerId } from "../../types/index.ts";
import { RunMemoryCache } from "../cache/run-memory.ts";
import { initFastHash } from "../hash/fast-hash.ts";
import type { ParentToWorkerMessage, WorkerToParentMessage } from "./messages.ts";
import { runExecutionUnit } from "./run-unit.ts";

const rawData = workerData as { readonly workerId?: number } | undefined;
const workerId = toWorkerId(rawData?.workerId ?? 1);
const targetCache = new Map<string, readonly FileSnapshot[]>();
const activeControllers = new Map<number, AbortController>();
const workerMemory = new RunMemoryCache();
const hashReady = initFastHash();

function send(message: WorkerToParentMessage): void {
  parentPort?.postMessage(message);
}

parentPort?.on("message", async (message: ParentToWorkerMessage) => {
  if (message === null || typeof message !== "object") return;

  if (message.type === "abort") {
    const controller = activeControllers.get(message.taskId);
    if (controller !== undefined) {
      const err = new Error("Cancelled");
      err.name = "AbortError";
      controller.abort(err);
    }
    return;
  }

  if (message.type === "run") {
    await hashReady;
    const {
      taskId,
      unit,
      cwd,
      targetsPayload,
      fingerprintsByTarget,
      failFast,
      debug,
      cacheEnabled,
      envFingerprint,
      version,
    } = message;

    for (const [targetName, entry] of Object.entries(targetsPayload)) {
      const cacheKey = `${targetName}\0${entry.fingerprint}`;
      targetCache.set(cacheKey, entry.files);
    }

    const targetsByName: Record<string, readonly FileSnapshot[]> = {};
    for (const [targetName, fingerprint] of Object.entries(fingerprintsByTarget)) {
      const cacheKey = `${targetName}\0${fingerprint}`;
      targetsByName[targetName] = targetCache.get(cacheKey) ?? [];
    }

    const controller = new AbortController();
    activeControllers.set(taskId, controller);

    try {
      const result = await runExecutionUnit({
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        cacheEnabled,
        envFingerprint,
        memory: workerMemory,
        version,
        signal: controller.signal,
        workerId,
        onProgress: (checker, update) => {
          send({ type: "progress", taskId, checker, update });
        },
        onEvent: (event) => {
          send({ type: "event", taskId, event });
        },
      });
      send({ type: "result", taskId, result });
    } catch (error) {
      send({
        type: "fatal",
        taskId,
        error: {
          message: error instanceof Error ? error.message : String(error),
          ...(error instanceof Error && error.stack !== undefined ? { stack: error.stack } : {}),
        },
      });
    } finally {
      activeControllers.delete(taskId);
    }
  }
});
