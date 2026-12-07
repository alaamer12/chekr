import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { serializeError, workerCrashError } from "../../errors/index.js";
import { runExecutionUnit } from "./run-unit.js";

const WORKER_ENTRY = new URL("./worker-entry.js", import.meta.url);
const PROCESS_ENTRY = fileURLToPath(new URL("./process-entry.js", import.meta.url));

function neededTargetNames(unit) {
  const names = new Set([unit.target]);
  if (unit.kind === "relationship") {
    for (const child of unit.children) names.add(child.target);
  }
  return [...names];
}

function crashOutcome(unit, kind, detail, cause, debug) {
  const structured = workerCrashError(unit.name, kind, detail, cause);
  const serialized = serializeError(structured, { includeInternal: debug, checker: unit.name });

  if (unit.kind === "relationship") {
    const summaries = unit.children.map((child) => ({
      name: child.name,
      parent: unit.name,
      familyType: "relationship",
      ...(child.doc !== undefined ? { doc: child.doc } : {}),
      description: child.description,
      status: "error",
      issueIds: [],
      durationMs: 0,
      filesScanned: 0,
    }));
    return {
      summaries,
      issues: [],
      errors: [serialized],
      warnings: [],
      diagnostics: [],
      suppressedIssues: [],
      suppressedOccurrences: [],
      cancelled: false,
    };
  }

  return {
    summaries: [
      {
        name: unit.name,
        ...(unit.parent !== undefined ? { parent: unit.parent } : {}),
        ...(unit.familyType !== undefined ? { familyType: unit.familyType } : {}),
        ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
        description: unit.description,
        status: "error",
        issueIds: [],
        durationMs: 0,
        filesScanned: 0,
      },
    ],
    issues: [],
    errors: [serialized],
    warnings: [],
    diagnostics: [],
    suppressedIssues: [],
    suppressedOccurrences: [],
    cancelled: false,
  };
}

class ManagedRunner {
  constructor(id, kind) {
    this.id = id;
    this.kind = kind;
    this.busy = false;
    this.dead = false;
    this.cachedFingerprints = new Set();
    this.currentTask = null;

    if (kind === "worker") {
      this.handle = new Worker(WORKER_ENTRY, { workerData: { workerId: id } });
      this.handle.on("message", (msg) => this.#onMessage(msg));
      this.handle.on("error", (err) => this.#onCrash(err));
      this.handle.on("exit", (code) => {
        this.dead = true;
        if (this.currentTask && code !== 0) {
          this.#onCrash(new Error(`Worker #${this.id} exited unexpectedly with code ${code}`));
        }
      });
    } else {
      this.handle = fork(PROCESS_ENTRY, [], {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        env: { ...process.env, CHEKR_WORKER_ID: String(id) },
      });
      this.handle.on("message", (msg) => this.#onMessage(msg));
      this.handle.on("error", (err) => this.#onCrash(err));
      this.handle.on("exit", (code) => {
        this.dead = true;
        if (this.currentTask && code !== 0) {
          this.#onCrash(new Error(`Subprocess #${this.id} exited unexpectedly with code ${code}`));
        }
      });
    }
  }

  #send(message) {
    if (this.kind === "worker") {
      this.handle.postMessage(message);
    } else if (this.handle.connected) {
      this.handle.send(message);
    }
  }

  #onMessage(message) {
    const task = this.currentTask;
    if (!task || message.taskId !== task.taskId) return;

    if (message.type === "progress") {
      task.onProgress?.(message.checker, message.update);
      return;
    }
    if (message.type === "event") {
      task.onEvent?.(message.event);
      return;
    }
    if (message.type === "result") {
      this.currentTask = null;
      this.busy = false;
      task.resolve(message.result);
      return;
    }
    if (message.type === "fatal") {
      this.currentTask = null;
      this.busy = false;
      task.resolve(
        crashOutcome(task.unit, this.kind, message.error.message, undefined, task.debug),
      );
    }
  }

  #onCrash(error) {
    this.dead = true;
    const task = this.currentTask;
    if (!task) return;
    this.currentTask = null;
    this.busy = false;
    const msg = error instanceof Error ? error.message : String(error);
    task.resolve(crashOutcome(task.unit, this.kind, msg, error, task.debug));
  }

  abortCurrent(reason) {
    if (!this.currentTask) return;
    this.#send({ type: "abort", taskId: this.currentTask.taskId, reason: String(reason ?? "") });
  }

  run(task) {
    this.busy = true;
    this.currentTask = task;

    const needed = neededTargetNames(task.unit);
    const targetsPayload = {};
    const fingerprintsByTarget = {};

    for (const targetName of needed) {
      const fp = task.fingerprintsByTarget[targetName] ?? "";
      fingerprintsByTarget[targetName] = fp;
      const cacheKey = `${targetName}\0${fp}`;
      if (!this.cachedFingerprints.has(cacheKey)) {
        this.cachedFingerprints.add(cacheKey);
        targetsPayload[targetName] = {
          fingerprint: fp,
          files: task.targetsByName[targetName] ?? [],
        };
      }
    }

    this.#send({
      type: "run",
      taskId: task.taskId,
      unit: task.unit,
      cwd: task.cwd,
      targetsPayload,
      fingerprintsByTarget,
      failFast: task.failFast,
      debug: task.debug,
      version: task.version,
    });
  }

  async destroy() {
    this.dead = true;
    if (this.kind === "worker") {
      await this.handle.terminate();
    } else {
      if (this.handle.connected) {
        this.handle.send({ type: "shutdown" });
      }
      this.handle.kill();
    }
  }
}

export function createExecutionPool({
  maxWorkers,
  targetsByName,
  fingerprintsByTarget,
  cwd,
  version,
}) {
  const runnersByKind = {
    worker: [],
    process: [],
  };
  let nextRunnerId = 1;
  let nextTaskId = 1;
  let closed = false;

  function acquireRunner(kind) {
    const pool = runnersByKind[kind];
    for (let i = pool.length - 1; i >= 0; i -= 1) {
      if (pool[i].dead) pool.splice(i, 1);
    }
    const idle = pool.find((runner) => !runner.busy);
    if (idle) return idle;
    if (pool.length < maxWorkers) {
      const created = new ManagedRunner(nextRunnerId++, kind);
      pool.push(created);
      return created;
    }
    return null;
  }

  async function submit({ unit, failFast, debug, signal, onProgress, onEvent }) {
    if (unit.isolation === "inline") {
      return runExecutionUnit({
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        version,
        signal,
        onProgress,
        onEvent,
        workerId: 0,
      });
    }

    const kind = unit.isolation === "process" ? "process" : "worker";
    let runner = acquireRunner(kind);
    while (!runner && !closed && !signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 4));
      runner = acquireRunner(kind);
    }

    if (closed || signal.aborted || !runner) {
      return runExecutionUnit({
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        version,
        signal,
        onProgress,
        onEvent,
        workerId: 0,
      });
    }

    const taskId = nextTaskId++;
    return new Promise((resolve) => {
      const onAbort = () => runner.abortCurrent(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });

      runner.run({
        taskId,
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        version,
        onProgress,
        onEvent,
        resolve: (outcome) => {
          signal.removeEventListener("abort", onAbort);
          resolve(outcome);
        },
      });
    });
  }

  async function destroy() {
    closed = true;
    const all = [...runnersByKind.worker, ...runnersByKind.process];
    await Promise.allSettled(all.map((runner) => runner.destroy()));
  }

  return { submit, destroy };
}
