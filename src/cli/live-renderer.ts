import type {
  CheckerStatus,
  FamilyTreeMeta,
  ProgressUpdate,
  RunEvent,
  SkipReason,
} from "../types/index.ts";
import { singleLine } from "./text.ts";

const RULE_WIDTH = 70;
const BAR_WIDTH = 12;
const FRAME_INTERVAL_MS = 66; // ~15 FPS cap prevents Main Thread terminal thrashing

function paint(text: string, code: string, color: boolean): string {
  return color ? `\u001B[${code}m${text}\u001B[0m` : text;
}

function progressBar(completed: number, total: number): string {
  const safeTotal = Math.max(1, total || 1);
  const ratio = Math.min(1, Math.max(0, (completed || 0) / safeTotal));
  const filled = Math.round(ratio * BAR_WIDTH);
  const pct = String(Math.round(ratio * 100)).padStart(3, " ");
  return `[${"█".repeat(filled)}${"░".repeat(BAR_WIDTH - filled)}] ${pct}%`;
}

type LiveTaskStatus = "pending" | "running" | CheckerStatus;

interface LiveTaskState {
  readonly status: LiveTaskStatus;
  readonly completed: number;
  readonly total: number;
  readonly issueCount: number;
  readonly durationMs: number;
  readonly workerId: number;
  readonly cached?: boolean;
  readonly phase?: string;
  readonly reason?: SkipReason;
}

export interface LiveRenderer {
  onEvent(event: RunEvent): void;
  onProgress(checker: string, update: ProgressUpdate): void;
}

export interface LiveRendererOptions {
  readonly write?: (chunk: string) => void;
  readonly isTTY?: boolean;
  readonly enabled?: boolean;
}

export function createLiveRenderer(options: LiveRendererOptions = {}): LiveRenderer {
  const { write, isTTY = false, enabled = false } = options;
  if (!enabled || typeof write !== "function") {
    return {
      onEvent() {},
      onProgress() {},
    };
  }
  const writeOutput = write;

  const color = isTTY;
  const state = {
    families: [] as readonly FamilyTreeMeta[],
    totalTasks: 0,
    totalFiles: 0,
    workers: 1,
    tasks: new Map<string, LiveTaskState>(),
    renderedLines: 0,
    lastRenderAt: 0,
  };
  let scheduledTimer: ReturnType<typeof setTimeout> | undefined;

  function clearScheduled(): void {
    if (scheduledTimer !== undefined) {
      clearTimeout(scheduledTimer);
      scheduledTimer = undefined;
    }
  }

  function renderFrameNow(): void {
    clearScheduled();
    state.lastRenderAt = Date.now();

    const lines: string[] = [
      `  ${paint("CHEKR", "1;36", color)}  running ${state.families.length} root checker(s) (${state.totalTasks} tasks) · ${state.totalFiles} files · ${state.workers} workers`,
      `  ${paint("─".repeat(RULE_WIDTH), "2", color)}`,
      "",
    ];

    for (const family of state.families) {
      const childNames =
        family.children.length > 0 ? family.children.map((c) => c.name) : [family.name];
      const states = childNames.map((name) => state.tasks.get(name));
      const allDone = states.every(
        (t) => t !== undefined && t.status !== "pending" && t.status !== "running",
      );
      const anyFailed = states.some((t) => t?.status === "failed" || t?.status === "error");
      const workerId = states.find((t) => t !== undefined && t.workerId > 0)?.workerId;

      const rootIcon = !allDone
        ? paint("◐", "1;33", color)
        : anyFailed
          ? paint("✗", "1;31", color)
          : paint("✓", "1;32", color);
      const langBadge = paint(` [${family.language}]`, "2", color);
      const familyBadge =
        family.familyType === "relationship" ? paint(" [relationship]", "2", color) : "";
      const workerBadge =
        workerId !== undefined ? paint(`  [worker #${workerId}]`, "2", color) : "";

      lines.push(
        `  ${rootIcon} ${paint(singleLine(family.name), "1", color)}${langBadge}${familyBadge}${workerBadge}`,
      );

      const docText = family.doc ?? family.description;
      for (const docLine of docText.split("\n")) {
        const clean = singleLine(docLine);
        if (clean.length > 0) lines.push(`  ${paint("│", "2", color)} ${paint(clean, "2", color)}`);
      }

      childNames.forEach((taskName, index) => {
        const isLast = index === childNames.length - 1;
        const branch = isLast ? "└──" : "├──";
        const label = taskName.includes("/") ? taskName.slice(taskName.indexOf("/") + 1) : taskName;
        const task: LiveTaskState = state.tasks.get(taskName) ?? {
          status: "pending",
          completed: 0,
          total: state.totalFiles,
          issueCount: 0,
          durationMs: 0,
          workerId: 0,
        };

        const paddedLabel = singleLine(label).padEnd(16);
        if (task.status === "passed" || task.status === "failed" || task.status === "error") {
          const icon =
            task.status === "passed" ? paint("✓", "1;32", color) : paint("✗", "1;31", color);
          const detail =
            task.status === "error"
              ? paint("error", "1;31", color)
              : task.issueCount > 0
                ? paint(`${task.issueCount} issue(s)`, "1;31", color)
                : paint("0 issues", "2", color);
          const timing =
            task.cached === true
              ? paint("(cached)", "1;36", color)
              : paint(`(${task.durationMs}ms)`, "2", color);
          const total = task.total || state.totalFiles;
          lines.push(
            `  ${branch} ${icon} ${paddedLabel} ${total}/${total} files  ${progressBar(total, total)}  ${detail} ${timing}`,
          );
        } else if (task.status === "skipped") {
          lines.push(
            `  ${branch} ${paint("⊘", "1;33", color)} ${paddedLabel} ${paint(`skipped (${task.reason ?? "skipped"})`, "2", color)}`,
          );
        } else if (task.status === "running") {
          const total = task.total || state.totalFiles;
          lines.push(
            `  ${branch} ${paint("◐", "1;33", color)} ${paddedLabel} ${task.completed}/${total} files  ${progressBar(task.completed, total)}  ${paint(`${task.phase ?? "scanning"}...`, "2", color)}`,
          );
        } else {
          lines.push(
            `  ${branch} ${paint("○", "2", color)} ${paint(paddedLabel, "2", color)} ${paint("queued", "2", color)}`,
          );
        }
      });

      lines.push("");
    }

    if (state.renderedLines > 0) {
      writeOutput(`\u001B[${state.renderedLines}A\u001B[0J`);
    }
    writeOutput(`${lines.join("\n")}\n`);
    state.renderedLines = lines.length;
  }

  function requestRender(immediate = false): void {
    if (!isTTY) return;
    if (immediate) {
      renderFrameNow();
      return;
    }
    const elapsed = Date.now() - state.lastRenderAt;
    if (elapsed >= FRAME_INTERVAL_MS) {
      renderFrameNow();
    } else if (scheduledTimer === undefined) {
      scheduledTimer = setTimeout(() => {
        scheduledTimer = undefined;
        renderFrameNow();
      }, FRAME_INTERVAL_MS - elapsed);
    }
  }

  return {
    onEvent(event: RunEvent): void {
      if (event.type === "run-start") {
        state.families = event.families;
        state.totalTasks = event.totalTasks;
        state.totalFiles = event.totalFiles;
        state.workers = event.workers;
        for (const family of state.families) {
          const names =
            family.children.length > 0 ? family.children.map((c) => c.name) : [family.name];
          for (const name of names) {
            state.tasks.set(name, {
              status: "pending",
              completed: 0,
              total: state.totalFiles,
              issueCount: 0,
              durationMs: 0,
              workerId: 0,
            });
          }
        }
        if (isTTY && state.families.length > 0) requestRender(true);
        return;
      }

      if (event.type === "checker-start") {
        const prev = state.tasks.get(event.checker);
        state.tasks.set(event.checker, {
          status: "running",
          completed: prev?.completed ?? 0,
          total: event.filesTotal,
          issueCount: 0,
          durationMs: 0,
          workerId: event.workerId,
          phase: "scanning",
        });
        if (isTTY) requestRender(false);
        else {
          const w = event.workerId > 0 ? ` [worker #${event.workerId}]` : "";
          writeOutput(`[${singleLine(event.checker)}] start${w}\n`);
        }
        return;
      }

      if (event.type === "checker-end") {
        const prev = state.tasks.get(event.checker);
        const summary = event.summary;
        state.tasks.set(event.checker, {
          status: summary.status,
          completed: prev?.total ?? state.totalFiles,
          total: prev?.total ?? state.totalFiles,
          issueCount: summary.issueIds.length,
          durationMs: summary.durationMs,
          workerId: prev?.workerId ?? event.workerId,
          ...(summary.cached !== undefined ? { cached: summary.cached } : {}),
          ...(summary.reason !== undefined ? { reason: summary.reason } : {}),
        });
        if (isTTY) requestRender(false);
        else {
          const tag = summary.cached === true ? "cached" : `${summary.durationMs}ms`;
          writeOutput(
            `[${singleLine(event.checker)}] ${summary.status} (${summary.issueIds.length} issues, ${tag})\n`,
          );
        }
        return;
      }

      if (event.type === "run-end") {
        clearScheduled();
        if (isTTY && state.renderedLines > 0) {
          writeOutput(`\u001B[${state.renderedLines}A\u001B[0J`);
          state.renderedLines = 0;
        }
      }
    },

    onProgress(checker: string, update: ProgressUpdate): void {
      const name = singleLine(checker || "targets");
      const phase = singleLine(update.phase);
      if (isTTY) {
        const prev = state.tasks.get(name);
        if (prev !== undefined) {
          state.tasks.set(name, {
            ...prev,
            status: "running",
            phase,
            completed: update.completed,
            total: update.total,
          });
          requestRender(false);
        }
      } else {
        writeOutput(`[${name}] ${phase} ${update.completed}/${update.total}\n`);
      }
    },
  };
}
