import { defineChecker } from "@chekr/cli/contracts";

function rawViolations(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.violations)) return value.violations;
  return value ? [value] : [];
}

function severity(value) {
  return value === "info" || value === "warning" || value === "error" ? value : "error";
}

function toIssues(value, fallbackFile, checkerName) {
  return rawViolations(value)
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => {
      const message = String(entry.message ?? entry.summary ?? entry.title ?? "Violation");
      const rule = String(entry.rule ?? entry.ruleId ?? entry.code ?? checkerName);
      const issueId = entry.issueId ?? entry.logicalId ?? entry.code ?? entry.ruleId;
      const standardKeys = new Set([
        "file",
        "line",
        "column",
        "endLine",
        "endColumn",
        "text",
        "message",
        "summary",
        "title",
        "severity",
        "rule",
        "ruleId",
        "code",
        "issueId",
        "logicalId",
        "occurrences",
        "fixStrategy",
        "fix",
        "suppressWhen",
        "role",
        "functionName",
        "metadata",
      ]);
      const customMetadata = Object.fromEntries(
        Object.entries(entry).filter(([key]) => !standardKeys.has(key)),
      );
      const occurrenceMetadata = { ...entry.metadata, ...customMetadata };
      const occurrences = Array.isArray(entry.occurrences)
        ? entry.occurrences
        : [
            {
              file: entry.file ?? fallbackFile,
              line: entry.line,
              column: entry.column,
              endLine: entry.endLine,
              endColumn: entry.endColumn,
              snippet: entry.text,
              role: entry.role,
              functionName: entry.functionName,
              metadata: occurrenceMetadata,
            },
          ];

      return {
        issueId,
        rule,
        message,
        severity: severity(entry.severity),
        fixStrategy: entry.fixStrategy ?? entry.fix,
        suppressWhen: entry.suppressWhen,
        occurrences,
        metadata: issueId ? occurrenceMetadata : undefined,
      };
    });
}

function legacyContext({ name, cwd, files, params, report, memory }) {
  return {
    cwd,
    checkId: name,
    step: 1,
    options: params.options ?? params.config ?? params,
    config: params.config ?? params,
    report,
    optimize: params.optimize === true,
    unmodifiedFiles: new Set(files.filter((file) => !file.changed).map((file) => file.path)),
    cachedViolations: [],
    graph: null,
    memory: memory ?? null,
  };
}

function parameters() {
  return {
    options: { type: "json", default: {} },
    config: { type: "json", default: {} },
  };
}

export function defineFileChecker({ name, description, run }) {
  return defineChecker({
    name,
    description,
    scope: "file",
    parameters: parameters(),
    async run({ files, params, cwd, signal, progress, memory }) {
      const issues = [];
      let checked = 0;
      for (const file of files) {
        signal.throwIfAborted();
        if (file.status !== "present" || file.text === null) continue;
        const context = legacyContext({
          name,
          cwd,
          files,
          params,
          memory,
          report: (value) => issues.push(...toIssues(value, file.path, name)),
        });
        const result = await run(file.text, file.path, context);
        issues.push(...toIssues(result, file.path, name));
        checked += 1;
        progress({ phase: "scan", completed: checked, total: files.length });
      }
      return { issues, stats: { filesChecked: checked } };
    },
  });
}

export function defineRepoChecker({ name, description, run, argumentMode = "progress" }) {
  return defineChecker({
    name,
    description,
    parameters: parameters(),
    async run({ files, params, cwd, signal, progress }) {
      signal.throwIfAborted();
      const issues = [];
      const context = legacyContext({
        name,
        cwd,
        files,
        params,
        report: (value) => issues.push(...toIssues(value, files[0]?.path ?? "", name)),
      });
      const paths = files.map((file) => file.path);
      const onProgress = (completed, total) => progress({ phase: "analyze", completed, total });
      let result;
      if (argumentMode === "options")
        result = await run(cwd, paths, params.options ?? params.config ?? params, context);
      else if (argumentMode === "files") result = await run(cwd, paths);
      else result = await run(cwd, paths, onProgress, context);
      issues.push(...toIssues(result, files[0]?.path ?? "", name));
      return { issues, stats: { filesChecked: paths.length } };
    },
  });
}
