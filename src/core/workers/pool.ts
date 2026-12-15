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
  type SkipReason,
  type TargetFingerprint,
  toDurationMs,
  toFileCount,
  toWorkerId,
} from "../../types/index.ts";
import type { RunMemoryCache } from "../cache/run-memory.ts";
import type { ChekrIndexStore } from "../cache/sqlite-store.ts";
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
const DEFAULT_TASK_TIMEOUT_MS = 120_000;

function neededTargetNames(unit: ExecutionUnit): readonly string[] {
  const names = new Set<string>([unit.target]);
  if (unit.kind === "relationship") {
    for (const child of unit.children) names.add(child.target);
  }
  return [...names];
}

export function skippedOutcomeForUnit(
  unit: ExecutionUnit,
  reason: SkipReason,
): UnitExecutionOutcome {
  if (unit.kind === "relationship") {
    const summaries: CheckerSummary[] = [];
    if (unit.runParent) {
      summaries.push({
        name: unit.name,
        familyType: "relationship",
        ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
        description: unit.description,
        status: "skipped",
        issueIds: [],
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
        reason,
      });
    }
    for (const child of unit.children) {
      summaries.push({
        name: child.name,
        parent: unit.name,
        familyType: "relationship",
        ...(child.doc !== undefined ? { doc: child.doc } : {}),
        description: child.description,
        status: "skipped",
        issueIds: [],
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
        reason,
      });
    }
    return {
      summaries,
      issues: [],
      errors: [],
      warnings: [],
      diagnostics: [],
      suppressedIssues: [],
      suppressedOccurrences: [],
      cancelled: reason === "cancelled",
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
        status: "skipped",
        issueIds: [],
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
        reason,
      },
    ],
    issues: [],
    errors: [],
    warnings: [],
    diagnostics: [],
    suppressedIssues: [],
    suppressedOccurrences: [],
    cancelled: reason === "cancelled",
  };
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
  readonly cacheEnabled: boolean;
  readonly envFingerprint: string;
  readonly version: PackageVersion;
  readonly timeoutMs: number;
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
  private stallTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly workerHandle: Worker | undefined;
  private readonly processHandle: ChildProcess | undefined;
  private readonly onIdle: () => void;

  public constructor(id: number, kind: "worker" | "process", onIdle: () => void) {
    this.id = id;
    this.kind = kind;
    this.onIdle = onIdle;

    if (kind === "worker") {
      const handle = new Worker(WORKER_ENTRY, { workerData: { workerId: id } });
      handle.on("message", (msg: WorkerToParentMessage) => this.onMessage(msg));
      handle.on("error", (err: Error) => this.onCrash(err));
      handle.on("exit", (code: number) => {
        this.dead = true;
        if (this.currentTask !== null && code !== 0) {
          this.onCrash(new Error(`Worker #${this.id} exited unexpectedly with code ${code}`));
        } else {
          this.onIdle();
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
        } else {
          this.onIdle();
        }
      });
      this.processHandle = handle;
    }
  }

  private send(message: ParentToWorkerMessage): void {
    if (this.workerHandle !== undefined) {
      this.workerHandle.postMessage(message);
    } else if (this.processHandle?.connected === true) {
      this.processHandle.send(message);
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== undefined) {
      clearTimeout(this.stallTimer);
      this.stallTimer = undefined;
    }
  }

  private armStallTimer(task: PendingTask): void {
    this.clearStallTimer();
    if (task.timeoutMs <= 0 || !Number.isFinite(task.timeoutMs)) return;
    this.stallTimer = setTimeout(() => {
      if (this.currentTask !== task) return;
      const msg = `Timed out after ${task.timeoutMs}ms with no progress (worker #${this.id} terminated)`;
      this.onCrash(new Error(msg));
      void this.destroy();
    }, task.timeoutMs);
  }

  private onMessage(message: WorkerToParentMessage): void {
    const task = this.currentTask;
    if (task === null || message.taskId !== task.taskId) return;

    // Heartbeat resets stall timer whenever the worker reports real progress!
    if (message.type === "progress") {
      this.armStallTimer(task);
      task.onProgress?.(message.checker, message.update);
      return;
    }
    if (message.type === "event") {
      this.armStallTimer(task);
      task.onEvent?.(message.event);
      return;
    }
    if (message.type === "result") {
      this.clearStallTimer();
      this.currentTask = null;
      this.busy = false;
      task.resolve(message.result);
      this.onIdle();
      return;
    }
    if (message.type === "fatal") {
      this.clearStallTimer();
      this.currentTask = null;
      this.busy = false;
      task.resolve(
        crashOutcome(task.unit, this.kind, message.error.message, undefined, task.debug),
      );
      this.onIdle();
    }
  }

  private onCrash(error: unknown): void {
    this.clearStallTimer();
    this.dead = true;
    const task = this.currentTask;
    this.currentTask = null;
    this.busy = false;
    if (task !== null) {
      const msg = error instanceof Error ? error.message : String(error);
      task.resolve(crashOutcome(task.unit, this.kind, msg, error, task.debug));
    }
    this.onIdle();
  }

  public abortCurrent(reason: unknown): void {
    if (this.currentTask === null) return;
    this.send({ type: "abort", taskId: this.currentTask.taskId, reason: String(reason ?? "") });
  }

  public run(task: PendingTask): void {
    this.busy = true;
    this.currentTask = task;
    this.armStallTimer(task);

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
      cacheEnabled: task.cacheEnabled,
      envFingerprint: task.envFingerprint,
      version: task.version,
    });
  }

  public async destroy(): Promise<void> {
    this.clearStallTimer();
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
  readonly cwd: AbsolutePath;
  readonly version: PackageVersion;
  readonly envFingerprint?: string;
  readonly store?: ChekrIndexStore;
  readonly memory?: RunMemoryCache;
  readonly timeoutMs?: number;
}

export interface SubmitTaskOptions {
  readonly unit: ExecutionUnit;
  readonly targetsByName: Readonly<Record<string, readonly FileSnapshot[]>>;
  readonly fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>>;
  readonly failFast: boolean;
  readonly debug: boolean;
  readonly cacheEnabled: boolean;
  readonly forceInline?: boolean;
  readonly signal: AbortSignal;
  readonly onProgress?: (checker: CheckerName, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
}

export interface ExecutionPool {
  submit(options: SubmitTaskOptions): Promise<UnitExecutionOutcome>;
  readonly activeWorkersSpawned: number;
  destroy(): Promise<void>;
}

/**
 * Lazy, event-driven Worker/Process pool:
 * - Zero workers spawned when all units hit L1 SQLite cache!
 * - Zero busy-wait polling (`setTimeout(4)` replaced with waiter queues).
 * - Never inverts abort into inline execution (immediately returns cancelled outcome!).
 * - Per-task stall watchdog kills & respawns only hung workers.
 */
export function createExecutionPool(options: CreatePoolOptions): ExecutionPool {
  const {
    maxWorkers,
    cwd,
    version,
    envFingerprint = "",
    store,
    memory,
    timeoutMs = DEFAULT_TASK_TIMEOUT_MS,
  } = options;
  const runnersByKind: Record<"worker" | "process", ManagedRunner[]> = {
    worker: [],
    process: [],
  };
  const waitersByKind: Record<"worker" | "process", Array<() => void>> = {
    worker: [],
    process: [],
  };
  let nextRunnerId = 1;
  let nextTaskId = 1;
  let closed = false;

  function totalAliveRunners(): number {
    let count = 0;
    for (const kind of ["worker", "process"] as const) {
      const pool = runnersByKind[kind];
      for (let i = pool.length - 1; i >= 0; i -= 1) {
        if (pool[i]?.dead === true) pool.splice(i, 1);
      }
      count += pool.length;
    }
    return count;
  }

  function wakeWaiter(kind: "worker" | "process"): void {
    const waiter =
      waitersByKind[kind].shift() ??
      waitersByKind[kind === "worker" ? "process" : "worker"].shift();
    waiter?.();
  }

  function acquireRunner(kind: "worker" | "process"): ManagedRunner | null {
    const pool = runnersByKind[kind];
    for (let i = pool.length - 1; i >= 0; i -= 1) {
      if (pool[i]?.dead === true) pool.splice(i, 1);
    }
    const idle = pool.find((runner) => !runner.busy);
    if (idle !== undefined) return idle;
    if (totalAliveRunners() < maxWorkers) {
      const created = new ManagedRunner(nextRunnerId++, kind, () => wakeWaiter(kind));
      pool.push(created);
      return created;
    }
    return null;
  }

  function waitForSlot(kind: "worker" | "process", signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      if (closed || signal.aborted) {
        resolve();
        return;
      }
      const onWake = (): void => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = (): void => {
        const list = waitersByKind[kind];
        const idx = list.indexOf(onWake);
        if (idx >= 0) list.splice(idx, 1);
        resolve();
      };
      waitersByKind[kind].push(onWake);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function submit(taskOpts: SubmitTaskOptions): Promise<UnitExecutionOutcome> {
    const {
      unit,
      targetsByName,
      fingerprintsByTarget,
      failFast,
      debug,
      cacheEnabled,
      forceInline = false,
      signal,
      onProgress,
      onEvent,
    } = taskOpts;

    // Fix Abort-to-Inline Inversion Bug: NEVER run a checker when cancelled or closed!
    if (closed || signal.aborted) {
      const skipped = skippedOutcomeForUnit(unit, "cancelled");
      for (const s of skipped.summaries) {
        onEvent?.({ type: "checker-end", checker: s.name, summary: s, workerId: toWorkerId(0) });
      }
      return skipped;
    }

    if (forceInline || unit.isolation === "inline") {
      return runExecutionUnit({
        unit,
        cwd,
        targetsByName,
        fingerprintsByTarget,
        failFast,
        debug,
        cacheEnabled,
        envFingerprint,
        ...(store !== undefined ? { store } : {}),
        ...(memory !== undefined ? { memory } : {}),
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
      await waitForSlot(kind, signal);
      if (closed || signal.aborted) break;
      runner = acquireRunner(kind);
    }

    if (closed || signal.aborted || runner === null) {
      const skipped = skippedOutcomeForUnit(unit, "cancelled");
      for (const s of skipped.summaries) {
        onEvent?.({ type: "checker-end", checker: s.name, summary: s, workerId: toWorkerId(0) });
      }
      return skipped;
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
        cacheEnabled,
        envFingerprint,
        version,
        timeoutMs,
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
    for (const kind of ["worker", "process"] as const) {
      while (waitersByKind[kind].length > 0) {
        waitersByKind[kind].shift()?.();
      }
    }
    const all = [...runnersByKind.worker, ...runnersByKind.process];
    await Promise.allSettled(all.map((runner) => runner.destroy()));
  }

  return {
    submit,
    get activeWorkersSpawned(): number {
      return nextRunnerId - 1;
    },
    destroy,
  };
}
