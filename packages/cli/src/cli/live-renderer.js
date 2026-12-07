import { singleLine } from "./text.js";

const RULE_WIDTH = 70;
const BAR_WIDTH = 12;

function paint(text, code, color) {
  return color ? `\u001B[${code}m${text}\u001B[0m` : text;
}

function progressBar(completed, total) {
  const safeTotal = Math.max(1, total || 1);
  const ratio = Math.min(1, Math.max(0, (completed || 0) / safeTotal));
  const filled = Math.round(ratio * BAR_WIDTH);
  const pct = String(Math.round(ratio * 100)).padStart(3, " ");
  return `[${"█".repeat(filled)}${"░".repeat(BAR_WIDTH - filled)}] ${pct}%`;
}

/**
 * Streams real-time execution tree progress to stderr.
 * Uses in-place ANSI cursor rewrites on TTY stderr and clean structured lines otherwise.
 */
export function createLiveRenderer({ write, isTTY = false, enabled = false } = {}) {
  if (!enabled || typeof write !== "function") {
    return {
      onEvent() {},
      onProgress() {},
    };
  }

  const color = isTTY;
  const state = {
    families: [],
    totalTasks: 0,
    totalFiles: 0,
    workers: 1,
    tasks: new Map(),
    renderedLines: 0,
  };

  function renderFrame() {
    const lines = [
      `  ${paint("CHEKR", "1;36", color)}  running ${state.families.length} root checker(s) (${state.totalTasks} tasks) · ${state.totalFiles} files · ${state.workers} workers`,
      `  ${paint("─".repeat(RULE_WIDTH), "2", color)}`,
      "",
    ];

    for (const family of state.families) {
      const childNames =
        family.children.length > 0 ? family.children.map((c) => c.name) : [family.name];
      const states = childNames.map((name) => state.tasks.get(name));
      const allDone = states.every((t) => t && t.status !== "pending" && t.status !== "running");
      const anyFailed = states.some((t) => t?.status === "failed" || t?.status === "error");
      const workerId = states.find((t) => t?.workerId > 0)?.workerId;

      const rootIcon = !allDone
        ? paint("◐", "1;33", color)
        : anyFailed
          ? paint("✗", "1;31", color)
          : paint("✓", "1;32", color);
      const familyBadge =
        family.familyType === "relationship" ? paint(" [relationship]", "2", color) : "";
      const workerBadge = workerId ? paint(`  [worker #${workerId}]`, "2", color) : "";

      lines.push(`  ${rootIcon} ${paint(singleLine(family.name), "1", color)}${familyBadge}${workerBadge}`);

      const docText = family.doc || family.description;
      if (docText) {
        for (const docLine of docText.split("\n")) {
          const clean = singleLine(docLine);
          if (clean) lines.push(`  ${paint("│", "2", color)} ${paint(clean, "2", color)}`);
        }
      }

      childNames.forEach((taskName, index) => {
        const isLast = index === childNames.length - 1;
        const branch = isLast ? "└──" : "├──";
        const label = taskName.includes("/")
          ? taskName.slice(taskName.indexOf("/") + 1)
          : taskName;
        const task = state.tasks.get(taskName) ?? {
          status: "pending",
          completed: 0,
          total: state.totalFiles,
          issueCount: 0,
          durationMs: 0,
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
          const total = task.total || state.totalFiles;
          lines.push(
            `  ${branch} ${icon} ${paddedLabel} ${total}/${total} files  ${progressBar(total, total)}  ${detail} ${paint(`(${task.durationMs}ms)`, "2", color)}`,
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
      write(`\u001B[${state.renderedLines}A\u001B[0J`);
    }
    write(`${lines.join("\n")}\n`);
    state.renderedLines = lines.length;
  }

  return {
    onEvent(event) {
      if (event.type === "run-start") {
        state.families = event.families ?? [];
        state.totalTasks = event.totalTasks ?? 0;
        state.totalFiles = event.totalFiles ?? 0;
        state.workers = event.workers ?? 1;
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
        if (isTTY && state.families.length > 0) renderFrame();
        return;
      }

      if (event.type === "checker-start") {
        const prev = state.tasks.get(event.checker) ?? {};
        state.tasks.set(event.checker, {
          ...prev,
          status: "running",
          total: event.filesTotal ?? state.totalFiles,
          workerId: event.workerId ?? 0,
          phase: "scanning",
        });
        if (isTTY) renderFrame();
        else {
          const w = event.workerId > 0 ? ` [worker #${event.workerId}]` : "";
          write(`[${singleLine(event.checker)}] start${w}\n`);
        }
        return;
      }

      if (event.type === "checker-end") {
        const prev = state.tasks.get(event.checker) ?? {};
        const summary = event.summary;
        state.tasks.set(event.checker, {
          ...prev,
          status: summary.status,
          completed: prev.total ?? state.totalFiles,
          issueCount: summary.issueIds?.length ?? 0,
          durationMs: summary.durationMs ?? 0,
          reason: summary.reason,
        });
        if (isTTY) renderFrame();
        else {
          write(
            `[${singleLine(event.checker)}] ${summary.status} (${summary.issueIds?.length ?? 0} issues, ${summary.durationMs ?? 0}ms)\n`,
          );
        }
        return;
      }

      if (event.type === "run-end" && isTTY && state.renderedLines > 0) {
        write(`\u001B[${state.renderedLines}A\u001B[0J`);
        state.renderedLines = 0;
      }
    },

    onProgress(checker, update) {
      const name = singleLine(checker || "targets");
      const phase = singleLine(update.phase);
      if (isTTY) {
        const prev = state.tasks.get(name);
        if (prev) {
          state.tasks.set(name, {
            ...prev,
            status: "running",
            phase,
            completed: update.completed,
            total: update.total,
          });
          renderFrame();
        }
      } else {
        write(`[${name}] ${phase} ${update.completed}/${update.total}\n`);
      }
    },
  };
}
