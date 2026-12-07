import { runExecutionUnit } from "./run-unit.js";

const workerId = Number(process.env.CHEKR_WORKER_ID || "1");
const targetCache = new Map();
const activeControllers = new Map();

function send(message) {
  if (typeof process.send === "function") {
    process.send(message);
  }
}

process.on("message", async (message) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "shutdown") {
    process.exit(0);
  }

  if (message.type === "abort") {
    const controller = activeControllers.get(message.taskId);
    if (controller) {
      const err = new Error("Cancelled");
      err.name = "AbortError";
      controller.abort(err);
    }
    return;
  }

  if (message.type === "run") {
    const { taskId, unit, cwd, targetsPayload, fingerprintsByTarget, failFast, debug, version } =
      message;

    if (targetsPayload) {
      for (const [targetName, entry] of Object.entries(targetsPayload)) {
        const cacheKey = `${targetName}\0${entry.fingerprint}`;
        targetCache.set(cacheKey, entry.files);
      }
    }

    const targetsByName = {};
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
          stack: error instanceof Error ? error.stack : undefined,
        },
      });
    } finally {
      activeControllers.delete(taskId);
    }
  }
});
