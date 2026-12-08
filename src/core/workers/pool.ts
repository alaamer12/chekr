import { type ChildProcess, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { serializeError, workerCrashError } from "../../errors/index.ts";
import {
  type AbsolutePath,
  type CheckerName,
  type CheckerSummary,
  type ExecutionUnit,
  type FileSnapshot,
  type PackageVersion,
  type ProgressUpdate,
  type RunEvent,
  type TargetFingerprint,
  toDurationMs,
  toFileCount,
  toWorkerId,
} from "../../types/index.ts";
import type {
  ParentToWorkerMessage,
  TargetTransferEntry,
  UnitExecutionOutcome,
  WorkerToParentMessage,
} from "./messages.ts";
import { runExecutionUnit } from "./run-unit.ts";

const SELF_URL = import.meta.url;
const ENTRY_EXTENSION = SELF_URL.endsWith(".ts") ? ".ts" : ".js";
const WORKER_ENTRY = new URL(`./worker-entry${ENTRY_EXTENSION}`, SELF_URL);
const PROCESS_ENTRY = fileURLToPath(new URL(`./process-entry${ENTRY_EXTENSION}`, SELF_URL));

function neededTargetNames(unit: ExecutionUnit): readonly string[] {
  const names = new Set<string>([unit.target]);
  if (unit.kind === "relationship") {
    for (const child of unit.children) names.add(child.target);
  }
  return [...names];
}

function crashOutcome(
  unit: ExecutionUnit,
  kind: "worker" | "process",
  detail: string,
  cause: unknown,
  debug: boolean,
): UnitExecutionOutcome {
  const structured = workerCrashError(unit.name, kind, detail, cause);
  const serialized = serializeError(structured, { includeInternal: debug, checker: unit.name });

  if (unit.kind === "relationship") {
    const summaries: CheckerSummary[] = unit.children.map((child) => ({
      name: child.name,
      parent: unit.name,
      familyType: "relationship",
      ...(child.doc !== undefined ? { doc: child.doc } : {}),
      description: child.description,
      status: "error",
      issueIds: [],
      durationMs: toDurationMs(0),
      filesScanned: toFileCount(0),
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
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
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

interface PendingTask {
  readonly taskId: number;
  readonly unit: ExecutionUnit;
  readonly cwd: AbsolutePath;
  readonly targetsByName: Readonly<Record<string, readonly FileSnapshot[]>>;
  readonly fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>>;
  readonly failFast: boolean;
  readonly debug: boolean;
  readonly version: PackageVersion;
  readonly onProgress?: (checker: CheckerName, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
  readonly resolve: (outcome: UnitExecutionOutcome) => void;
}

class ManagedRunner {
  public readonly id: number;
  public readonly kind: "worker" | "process";
  public busy = false;
  public dead = false;
  private readonly cachedFingerprints = new Set<string>();
  private currentTask: PendingTask | null = null;
  private readonly workerHandle: Worker | undefined;
  private readonly processHandle: ChildProcess | undefined;

  public constructor(id: number, kind: "worker" | "process") {
    this.id = id;
    this.kind = kind;

    if (kind === "worker") {
      const handle = new Worker(WORKER_ENTRY, { workerData: { workerId: id } });
      handle.on("message", (msg: WorkerToParentMessage) => this.onMessage(msg));
      handle.on("error", (err: Error) => this.onCrash(err));
      handle.on("exit", (code: number) => {
        this.dead = true;
        if (this.currentTask !== null && code !== 0) {
          this.onCrash(new Error(`Worker #${this.id} exited unexpectedly with code ${code}`));
        }
      });
      this.workerHandle = handle;
    } else {
      const handle = fork(PROCESS_ENTRY, [], {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        env: { ...process.env, CHEKR_WORKER_ID: String(id) },
      });
      handle.on("message", (msg: WorkerToParentMessage) => this.onMessage(msg));
      handle.on("error", (err: Error) => this.onCrash(err));
      handle.on("exit", (code: number | null) => {
        this.dead = true;
        if (this.currentTask !== null && code !== 0) {
          this.onCrash(
            new Error(`Subprocess #${this.id} exited unexpectedly with code ${String(code)}`),
          );
        }
      });
      this.processHandle = handle;
    }
  }

  private send(message: ParentToWorkerMessage): void {
    if (this.workerHandle !== undefined) {
      this.workerHandle.postMessage(message);
    } else if (this.processHandle !== undefined && this.processHandle.connected) {
      this.processHandle.send(message);
    }
  }

  private onMessage(message: WorkerToParentMessage): void {
    const task = this.currentTask;
    if (task === null || message.taskId !== task.taskId) return;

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

  private onCrash(error: unknown): void {
    this.dead = true;
    const task = this.currentTask;
    if (task === null) return;
    this.currentTask = null;
    this.busy = false;
    const msg = error instanceof Error ? error.message : String(error);
    task.resolve(crashOutcome(task.unit, this.kind, msg, error, task.debug));
  }

  public abortCurrent(reason: unknown): void {
    if (this.currentTask === null) return;
    this.send({ type: "abort", taskId: this.currentTask.taskId, reason: String(reason ?? "") });
  }

  public run(task: PendingTask): void {
    this.busy = true;
    this.currentTask = task;

    const needed = neededTargetNames(task.unit);
    const targetsPayload: Record<string, TargetTransferEntry> = {};
    const fingerprintsByTarget: Record<string, TargetFingerprint> = {};

    for (const targetName of needed) {
      const fp = task.fingerprintsByTarget[targetName] ?? ("" as TargetFingerprint);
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

    this.send({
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

  public async destroy(): Promise<void> {
    this.dead = true;
    if (this.workerHandle !== undefined) {
      await this.workerHandle.terminate();
    } else if (this.processHandle !== undefined) {
      if (this.processHandle.connected) {
        this.processHandle.send({ type: "shutdown" });
      }
      this.processHandle.kill();
    }
  }
}

export interface CreatePoolOptions {
  readonly maxWorkers: number;
  readonly targetsByName: Readonly<Record<string, readonly FileSnapshot[]>>;
  readonly fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>>;
  readonly cwd: AbsolutePath;
  readonly version: PackageVersion;
}

export interface SubmitTaskOptions {
  readonly unit: ExecutionUnit;
  readonly failFast: boolean;
  readonly debug: boolean;
  readonly signal: AbortSignal;
  readonly onProgress?: (checker: CheckerName, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
}

export interface ExecutionPool {
  submit(options: SubmitTaskOptions): Promise<UnitExecutionOutcome>;
  destroy(): Promise<void>;
}

export function createExecutionPool(options: CreatePoolOptions): ExecutionPool {
  const { maxWorkers, targetsByName, fingerprintsByTarget, cwd, version } = options;
  const runnersByKind: Record<"worker" | "process", ManagedRunner[]> = {
    worker: [],
    process: [],
  };
  let nextRunnerId = 1;
  let nextTaskId = 1;
  let closed = false;

  function acquireRunner(kind: "worker" | "process"): ManagedRunner | null {
    const pool = runnersByKind[kind];
    for (let i = pool.length - 1; i >= 0; i -= 1) {
      if (pool[i]!.dead) pool.splice(i, 1);
    }
    const idle = pool.find((runner) => !runner.busy);
    if (idle !== undefined) return idle;
    if (pool.length < maxWorkers) {
      const created = new ManagedRunner(nextRunnerId++, kind);
      pool.push(created);
      return created;
    }
    return null;
  }

  async function submit(taskOpts: SubmitTaskOptions): Promise<UnitExecutionOutcome> {
    const { unit, failFast, debug, signal, onProgress, onEvent } = taskOpts;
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
        ...(onProgress !== undefined ? { onProgress } : {}),
        ...(onEvent !== undefined ? { onEvent } : {}),
        workerId: toWorkerId(0),
      });
    }

    const kind: "worker" | "process" = unit.isolation === "process" ? "process" : "worker";
    let runner = acquireRunner(kind);
    while (runner === null && !closed && !signal.aborted) {
      await new Promise<void>((resolve) => setTimeout(resolve, 4));
      runner = acquireRunner(kind);
    }

    if (closed || signal.aborted || runner === null) {
      return runExecutionUnit({
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        version,
        signal,
        ...(onProgress !== undefined ? { onProgress } : {}),
        ...(onEvent !== undefined ? { onEvent } : {}),
        workerId: toWorkerId(0),
      });
    }

    const activeRunner = runner;
    const taskId = nextTaskId++;
    return new Promise<UnitExecutionOutcome>((resolve) => {
      const onAbort = (): void => activeRunner.abortCurrent(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });

      activeRunner.run({
        taskId,
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        version,
        ...(onProgress !== undefined ? { onProgress } : {}),
        ...(onEvent !== undefined ? { onEvent } : {}),
        resolve: (outcome) => {
          signal.removeEventListener("abort", onAbort);
          resolve(outcome);
        },
      });
    });
  }

  async function destroy(): Promise<void> {
    closed = true;
    const all = [...runnersByKind.worker, ...runnersByKind.process];
    await Promise.allSettled(all.map((runner) => runner.destroy()));
  }

  return { submit, destroy };
}
