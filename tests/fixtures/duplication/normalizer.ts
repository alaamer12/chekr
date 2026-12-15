// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
export function buildLocalScope(fnNode) {
  const paramNames = new Set(
    fnNode.params
      .map((parameter) =>
        parameter
          .replace(/^\.\.\./, "")
          .replace(/^\{.*\}$/, "")
          .replace(/^\[.*\]$/, "")
          .trim(),
      )
      .filter((parameter) => /^[a-zA-Z_$][\w$]*$/.test(parameter)),
  );

  const localNames = new Set();
  const declarationPattern = /\b(?:const|let|var)\s+(\{[^}]+\}|\[[^\]]+\]|[a-zA-Z_$][\w$]*)/g;

  function addDeclaredName(declaration) {
    if (declaration.startsWith("{")) {
      const inner = declaration.slice(1, -1);
      for (const part of inner.split(",")) {
        const name = part.trim().split(":")[0].trim().split("=")[0].trim();
        if (/^[a-zA-Z_$][\w$]*$/.test(name)) localNames.add(name);
      }
    } else if (declaration.startsWith("[")) {
      const inner = declaration.slice(1, -1);
      for (const part of inner.split(",")) {
        const name = part.trim().split("=")[0].trim();
        if (/^[a-zA-Z_$][\w$]*$/.test(name)) localNames.add(name);
      }
    } else {
      localNames.add(declaration);
    }
  }

  for (const statement of fnNode.bodyStmts) {
    for (const match of statement.matchAll(declarationPattern)) {
      addDeclaredName(match[1]);
      const rest = statement.slice(match.index + match[0].length);
      let depth = 0;
      let pendingName = "";
      let afterComma = false;
      for (const character of rest) {
        if ("([{".includes(character)) {
          depth += 1;
          afterComma = false;
          pendingName = "";
        } else if (")]}".includes(character)) {
          depth -= 1;
        } else if (depth === 0 && character === ",") {
          afterComma = true;
          pendingName = "";
        } else if (depth === 0 && afterComma) {
          if (/[\w$]/.test(character)) {
            pendingName += character;
          } else if (
            pendingName &&
            (character === "=" ||
              character === "," ||
              character === ";" ||
              character === " " ||
              character === ":")
          ) {
            if (/^[a-zA-Z_$][\w$]*$/.test(pendingName)) localNames.add(pendingName);
            pendingName = "";
            afterComma = character === ",";
          } else if (character !== " " && character !== "\t") {
            afterComma = false;
            pendingName = "";
          }
        }
      }
      if (pendingName && /^[a-zA-Z_$][\w$]*$/.test(pendingName)) {
        localNames.add(pendingName);
      }
    }
  }

  return { paramNames, localNames };
}

export function normalizeStatement(raw, localScope, params, config) {
  let text = raw;
  if (config.normalize.comments) text = stripComments(text);
  if (config.normalize.typeAnnotations) text = stripTypeAnnotations(text);
  if (config.normalize.semicolons) text = text.replace(/;\s*$/, "");
  text = renameLocals(text, localScope, params, config);
  text = normalizeLiterals(text, config);
  text = normalizeOperators(text, config);
  return text.replace(/\s+/g, " ").trim();
}

function stripComments(text) {
  return text.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function stripTypeAnnotations(text) {
  text = text.replace(/\bas\s+[\w<>[\]|&?,\s.]+(?=[,;)\s]|$)/g, "");
  text = text.replace(/(\w)!/g, "$1");
  text = text.replace(/\)\s*:\s*[\w<>[\]|&?,\s.]+\s*\{/g, ") {");
  text = text.replace(/:\s*[\w<>[\]|&?,\s.]+(?=\s*=)/g, "");
  text = text.replace(/\b(\w+)<[\w<>[\]|&?,\s.]+>(?=\s*\()/g, "$1");
  return text;
}

export function renameLocals(text, localScope, params, config) {
  const { paramNames, localNames } = localScope;
  const renameMap = new Map();
  let nextLocal = 0;
  const paramIndex = new Map();
  let parameterIndex = 0;
  for (const parameter of params) {
    if (/^[a-zA-Z_$][\w$]*$/.test(parameter)) {
      paramIndex.set(parameter, parameterIndex);
    }
    parameterIndex += 1;
  }

  const tokenPattern = /(?<!\.)(?<!\w)\b([a-zA-Z_$][\w$]*)\b(?!\s*\()/g;
  for (const match of text.matchAll(tokenPattern)) {
    const name = match[1];
    if (renameMap.has(name)) continue;
    if (config.normalize.paramNames && paramNames.has(name)) {
      const index = paramIndex.has(name) ? paramIndex.get(name) : nextLocal++;
      renameMap.set(name, `$P_${index}`);
    } else if (config.normalize.variableNames && localNames.has(name)) {
      renameMap.set(name, `$L_${nextLocal++}`);
    }
  }

  if (renameMap.size === 0) return text;
  let result = text;
  for (const [original, renamed] of renameMap) {
    const pattern = new RegExp(`(?<!\\.)(?<!\\w)\\b${escapeRegex(original)}\\b`, "g");
    result = result.replace(pattern, renamed);
  }
  return result;
}

function normalizeLiterals(text, config) {
  if (config.normalize.stringLiterals) {
    text = text.replace(/`([^`]*)`/g, (_, content) => {
      const replaced = content.replace(/\$\{[^}]*\}/g, (match) => match);
      return `\`${replaced.replace(/[^${}]+/g, "STR")}\``;
    });
    text = text.replace(/"[^"]*"/g, "STR");
    text = text.replace(/'[^']*'/g, "STR");
  }
  if (config.normalize.numericLiterals) {
    text = text.replace(/\b-?\d[\d._]*\b/g, "NUM");
  }
  return text;
}

function normalizeOperators(text, config) {
  if (config.normalize.optionalChaining) {
    text = text
      .replace(/\?\./g, ".")
      .replace(/\?\[/g, "[")
      .replace(/\?\(\)/g, "()");
  }
  return text;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BLOCK_PENALTY_PER_LEVEL = 0.9;
const MAX_UNWRAP_DEPTH = 4;

const CALLBACK_METHODS = new Set([
  "map",
  "reduce",
  "reduceRight",
  "filter",
  "forEach",
  "find",
  "findIndex",
  "flatMap",
  "every",
  "some",
  "sort",
]);

function sliceStatement(source, statement) {
  const [start, end] = statement.range ?? [statement.start, statement.end];
  return {
    raw: source.slice(start, end),
    astNode: statement,
  };
}

function getInnerStatements(astNode, source) {
  if (!astNode) return null;
  if (astNode.type === "TryStatement") {
    return (astNode.block?.body ?? []).map((statement) => sliceStatement(source, statement));
  }
  if (astNode.type === "IfStatement") {
    const body =
      astNode.consequent?.type === "BlockStatement"
        ? astNode.consequent.body
        : astNode.consequent
          ? [astNode.consequent]
          : [];
    const isSingleGuard =
      body.length === 1 &&
      (body[0].type === "ReturnStatement" || body[0].type === "ThrowStatement");
    if (isSingleGuard || body.length === 0) return null;
    return body.map((statement) => sliceStatement(source, statement));
  }
  if (
    astNode.type === "WhileStatement" ||
    astNode.type === "DoWhileStatement" ||
    astNode.type === "ForStatement" ||
    astNode.type === "ForOfStatement" ||
    astNode.type === "ForInStatement"
  ) {
    const body =
      astNode.body?.type === "BlockStatement"
        ? astNode.body.body
        : astNode.body
          ? [astNode.body]
          : [];
    return body.length > 0 ? body.map((statement) => sliceStatement(source, statement)) : null;
  }
  if (astNode.type === "LabeledStatement") {
    const body =
      astNode.body?.type === "BlockStatement"
        ? astNode.body.body
        : astNode.body
          ? [astNode.body]
          : [];
    return body.length > 0 ? body.map((statement) => sliceStatement(source, statement)) : null;
  }
  return null;
}

function getCallbackInnerStatements(astNode, source) {
  if (!astNode) return null;
  let callNode = null;
  if (astNode.type === "VariableDeclaration") {
    const init = astNode.declarations?.[0]?.init;
    if (init?.type === "CallExpression") callNode = init;
    else if (init?.type === "AwaitExpression" && init.argument?.type === "CallExpression") {
      callNode = init.argument;
    }
  } else if (astNode.type === "ExpressionStatement") {
    const expression = astNode.expression;
    if (expression?.type === "CallExpression") callNode = expression;
    else if (
      expression?.type === "AwaitExpression" &&
      expression.argument?.type === "CallExpression"
    ) {
      callNode = expression.argument;
    } else if (
      expression?.type === "AssignmentExpression" &&
      expression.right?.type === "CallExpression"
    ) {
      callNode = expression.right;
    }
  } else if (astNode.type === "ReturnStatement" && astNode.argument?.type === "CallExpression") {
    callNode = astNode.argument;
  }

  if (callNode?.callee?.type !== "MemberExpression") return null;
  if (!CALLBACK_METHODS.has(callNode.callee.property?.name)) return null;
  const callback = callNode.arguments?.[0];
  if (
    !callback ||
    (callback.type !== "ArrowFunctionExpression" && callback.type !== "FunctionExpression") ||
    callback.body?.type !== "BlockStatement"
  ) {
    return null;
  }
  const body = callback.body.body ?? [];
  return body.length > 0 ? body.map((statement) => sliceStatement(source, statement)) : null;
}

function collectUnwrappedRows(
  astNode,
  source,
  localScope,
  params,
  config,
  depth,
  basePenalty,
  rows,
) {
  if (depth > MAX_UNWRAP_DEPTH) return;

  const penalty = basePenalty * BLOCK_PENALTY_PER_LEVEL;
  const innerStatements =
    getInnerStatements(astNode, source) ?? getCallbackInnerStatements(astNode, source);
  if (!innerStatements) return;

  for (const { raw, astNode: innerNode } of innerStatements) {
    rows.push({
      raw,
      normalized: normalizeStatement(raw, localScope, params, config),
      startLine: astNode.loc?.start?.line ?? 0,
      endLine: astNode.loc?.end?.line ?? 0,
      unwrapped: true,
      simPenalty: penalty,
      unwrapDepth: depth,
    });
    collectUnwrappedRows(innerNode, source, localScope, params, config, depth + 1, penalty, rows);
  }
}

export function normalizeFn(fnNode, config) {
  const localScope = buildLocalScope(fnNode);
  const rows = [];
  const source = fnNode._source ?? "";

  for (let index = 0; index < fnNode.bodyStmts.length; index += 1) {
    const raw = fnNode.bodyStmts[index];
    const astNode = fnNode.bodyAstNodes?.[index] ?? null;
    const startLine = astNode?.loc?.start?.line ?? fnNode.startLine + index;
    const endLine = astNode?.loc?.end?.line ?? startLine;
    rows.push({
      raw,
      normalized: normalizeStatement(raw, localScope, fnNode.params, config),
      startLine,
      endLine,
      stmtIndex: index,
      unwrapped: false,
      simPenalty: 1,
      unwrapDepth: 0,
    });

    if (astNode && source) {
      collectUnwrappedRows(astNode, source, localScope, fnNode.params, config, 1, 1, rows);
    }
  }
  return rows;
}
