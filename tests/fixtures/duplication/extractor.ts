// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
import { parse } from "@babel/parser";

function parserPlugins(filePath, config) {
  const plugins = [];
  const isTypeScript = config.parser.tsEnabled && /\.[cm]?tsx?$/.test(filePath);
  const isJsx = config.parser.jsxEnabled && /\.[jt]sx$/.test(filePath);
  if (isTypeScript) plugins.push("typescript");
  if (isJsx) plugins.push("jsx");
  return plugins;
}

export function parseFile(source, filePath, config) {
  try {
    const ast = parse(source, {
      sourceType: "unambiguous",
      loc: true,
      range: true,
      attachComment: false,
      tokens: false,
      errorRecovery: false,
      plugins: parserPlugins(filePath, config),
    });
    return { functions: walkAST(ast.program, source, filePath, config), diagnostics: [] };
  } catch (error) {
    const line = error.loc?.line;
    const column = error.loc?.column === undefined ? undefined : error.loc.column + 1;
    return {
      functions: extractFallback(source, filePath, config),
      diagnostics: [
        {
          code: "parser-fallback",
          message: `Babel parsing failed; using state-machine extraction: ${error.message}`,
          line,
          column,
          metadata: { parser: "babel", fallback: "state-machine" },
        },
      ],
    };
  }
}

function walkAST(ast, source, filePath, config) {
  const results = [];

  function visit(node, parentNode, enclosingFn, depth) {
    if (!node || typeof node !== "object") return;

    let fnNode = null;
    if (node.type === "FunctionDeclaration") {
      fnNode = extractFn(node, source, filePath, "named", parentNode, enclosingFn, depth);
    } else if (node.type === "FunctionExpression") {
      const kind = node.id ? "named" : "arrow";
      fnNode = extractFn(node, source, filePath, kind, parentNode, enclosingFn, depth);
    } else if (node.type === "ArrowFunctionExpression") {
      fnNode = extractFn(node, source, filePath, "arrow", parentNode, enclosingFn, depth);
    } else if (node.type === "ClassMethod") {
      const kinds = {
        method: "method",
        constructor: "constructor",
        get: "getter",
        set: "setter",
      };
      fnNode = extractFn(
        node,
        source,
        filePath,
        kinds[node.kind] ?? "method",
        node,
        enclosingFn,
        depth,
        node,
      );
    } else if (node.type === "ObjectMethod") {
      const kinds = { method: "object-method", get: "getter", set: "setter" };
      fnNode = extractFn(
        node,
        source,
        filePath,
        kinds[node.kind] ?? "object-method",
        node,
        enclosingFn,
        depth,
        node,
      );
    } else if (node.type === "Property" && node.method) {
      fnNode = extractFn(
        node.value,
        source,
        filePath,
        "object-method",
        node,
        enclosingFn,
        depth,
        node,
      );
    } else if (
      node.type === "ClassProperty" &&
      node.value &&
      (node.value.type === "ArrowFunctionExpression" || node.value.type === "FunctionExpression")
    ) {
      const kind = node.value.type === "ArrowFunctionExpression" ? "arrow" : "method";
      fnNode = extractFn(node.value, source, filePath, kind, node, enclosingFn, depth, node);
    }

    if (fnNode) {
      if (shouldIncludeFn(fnNode, config)) results.push(fnNode);
      if (config.include.nested && fnNode.bodyNode) walkBody(fnNode.bodyNode, fnNode, depth + 1);
      return;
    }

    for (const key of Object.keys(node)) {
      if (key === "parent" || key === "loc" || key === "range") continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const entry of child) {
          if (entry && typeof entry.type === "string") visit(entry, node, enclosingFn, depth);
        }
      } else if (child && typeof child.type === "string") {
        visit(child, node, enclosingFn, depth);
      }
    }
  }

  function walkBody(bodyNode, enclosingFn, depth) {
    if (!bodyNode?.body) return;
    for (const statement of bodyNode.body) visitForNested(statement, enclosingFn, depth);
  }

  function visitForNested(node, enclosingFn, depth) {
    if (!node || typeof node !== "object") return;

    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      const fnNode = extractFn(node, source, filePath, "nested", node, enclosingFn, depth);
      if (fnNode && shouldIncludeFn(fnNode, config)) {
        results.push(fnNode);
        if (config.include.nested && fnNode.bodyNode) {
          walkBody(fnNode.bodyNode, fnNode, depth + 1);
        }
      }
      return;
    }

    for (const key of Object.keys(node)) {
      if (["parent", "type", "loc", "range"].includes(key)) continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const entry of child) {
          if (entry && typeof entry.type === "string") {
            visitForNested(entry, enclosingFn, depth);
          }
        }
      } else if (child && typeof child.type === "string") {
        visitForNested(child, enclosingFn, depth);
      }
    }
  }

  for (const node of ast.body ?? []) visit(node, null, null, 0);
  return results;
}

function nodeRange(node) {
  return node.range ?? [node.start, node.end];
}

function extractFn(node, source, filePath, kind, parentNode, enclosingFn, depth, methodDef = null) {
  if (!node?.loc || !node.body) return null;

  const outerNode = methodDef ?? node;
  const name = inferFnName(outerNode, parentNode);
  const params = extractParams(node);
  const modifiers = extractModifiers(outerNode, node);
  const parent = inferParent(parentNode);
  let bodyStmts = [];
  let bodyNode = null;
  let bodyAstNodes = [];

  if (node.body.type === "BlockStatement") {
    bodyNode = node.body;
    const statements = node.body.body ?? [];
    bodyStmts = statements.map((statement) => {
      const [start, end] = nodeRange(statement);
      return source.slice(start, end);
    });
    bodyAstNodes = statements;
  } else {
    const [start, end] = nodeRange(node.body);
    bodyStmts = [`return ${source.slice(start, end)}`];
  }

  const [start, end] = nodeRange(node);
  return {
    kind,
    name,
    file: filePath,
    source: source.slice(start, end),
    startLine: node.loc.start.line,
    endLine: node.loc.end.line,
    startColumn: node.loc.start.column + 1,
    endColumn: node.loc.end.column + 1,
    modifiers,
    isAsync: node.async ?? false,
    isGenerator: node.generator ?? false,
    params,
    bodyStmts,
    bodyAstNodes,
    bodyNode,
    _source: source,
    parent,
    enclosingFn,
    depth,
  };
}

function inferFnName(node, parentNode) {
  if (node?.id?.name) return node.id.name;
  if (node?.key) {
    if (node.key.type === "Identifier") return node.key.name;
    if (node.key.type === "PrivateName") return `#${node.key.id.name}`;
    if ("value" in node.key) return String(node.key.value);
  }

  if (parentNode?.type === "VariableDeclarator" && parentNode.id?.name) {
    return parentNode.id.name;
  }
  if (
    (parentNode?.type === "Property" || parentNode?.type === "ObjectProperty") &&
    parentNode.key?.name
  ) {
    return parentNode.key.name;
  }
  if (parentNode?.type === "AssignmentExpression" && parentNode.left?.name) {
    return parentNode.left.name;
  }
  return null;
}

function extractParams(node) {
  if (!node.params) return [];
  return node.params.map((parameter) => {
    if (parameter.type === "Identifier") return parameter.name;
    if (parameter.type === "AssignmentPattern") return parameter.left?.name ?? "{default}";
    if (parameter.type === "RestElement") return `...${parameter.argument?.name ?? "args"}`;
    if (parameter.type === "ObjectPattern") return "{destructured}";
    if (parameter.type === "ArrayPattern") return "[destructured]";
    if (parameter.type === "TSParameterProperty") {
      return extractParams({ params: [parameter.parameter] })[0];
    }
    return "{unknown}";
  });
}

function extractModifiers(outerNode, fnNode) {
  const modifiers = [];
  if (outerNode.accessibility) modifiers.push(outerNode.accessibility);
  if (outerNode.static) modifiers.push("static");
  if (outerNode.readonly) modifiers.push("readonly");
  if (outerNode.abstract) modifiers.push("abstract");
  if (fnNode.async) modifiers.push("async");
  if (fnNode.generator) modifiers.push("generator");
  return modifiers;
}

function inferParent(parentNode) {
  if (!parentNode) return { kind: "module", name: null };
  if (parentNode.type === "ClassDeclaration" || parentNode.type === "ClassExpression") {
    return { kind: "class", name: parentNode.id?.name ?? null };
  }
  if (parentNode.type === "ClassBody") return { kind: "class", name: null };
  if (parentNode.type === "ObjectExpression") return { kind: "object", name: null };
  if (
    parentNode.type === "FunctionDeclaration" ||
    parentNode.type === "FunctionExpression" ||
    parentNode.type === "ArrowFunctionExpression"
  ) {
    return { kind: "function", name: parentNode.id?.name ?? null };
  }
  if (parentNode.type === "ClassMethod" || parentNode.type === "MethodDefinition") {
    return { kind: "class", name: null };
  }
  return { kind: null, name: null };
}

function shouldIncludeFn(fn, config) {
  const { include, exclude } = config;
  if (fn.bodyStmts.length < include.minBodyStmts) return false;
  if (fn.bodyStmts.length > include.maxBodyStmts) return false;
  if (include.kinds.length > 0 && !include.kinds.includes(fn.kind)) return false;
  if (
    include.modifiers.length > 0 &&
    !include.modifiers.every((modifier) => fn.modifiers.includes(modifier))
  ) {
    return false;
  }
  if (
    include.namePatterns.length > 0 &&
    fn.name &&
    !include.namePatterns.some((pattern) => new RegExp(pattern).test(fn.name))
  ) {
    return false;
  }
  if (
    exclude.namePatterns.length > 0 &&
    fn.name &&
    exclude.namePatterns.some((pattern) => new RegExp(pattern).test(fn.name))
  ) {
    return false;
  }
  if (exclude.testFiles && /\.(test|spec)\.[jt]sx?$/.test(fn.file)) return false;
  return true;
}

export function extractFallback(source, filePath, config) {
  const functions = [];
  const lines = source.split("\n");
  const functionPattern = /(?:async\s+)?function\s*(\w*)\s*\(([^)]*)\)\s*\{/g;
  const arrowPattern =
    /(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>\s*\{/g;

  function extractBody(startIndex) {
    let depth = 0;
    let bodyStart = -1;
    const bodyLines = [];
    for (let lineIndex = startIndex; lineIndex < lines.length; lineIndex += 1) {
      for (const character of lines[lineIndex]) {
        if (character === "{") {
          depth += 1;
          if (depth === 1) bodyStart = lineIndex;
        }
        if (character === "}") depth -= 1;
      }
      if (bodyStart >= 0) bodyLines.push(lines[lineIndex]);
      if (bodyStart >= 0 && depth <= 0) {
        return { bodyLines, startLine: bodyStart + 1, endLine: lineIndex + 1 };
      }
    }
    return null;
  }

  function addFunction(match, kind) {
    const name = match[1] || null;
    const lineNumber = source.slice(0, match.index).split("\n").length;
    const extracted = extractBody(lineNumber - 1);
    if (!extracted) return;

    const bodyText = withoutOuterBraces(extracted.bodyLines.join("\n"));
    const bodyStmts = segmentFallback(bodyText);
    const fn = {
      kind,
      name,
      file: filePath,
      source: lines.slice(extracted.startLine - 1, extracted.endLine).join("\n"),
      startLine: extracted.startLine,
      endLine: extracted.endLine,
      startColumn: 1,
      endColumn: 1,
      modifiers: [],
      isAsync: match[0].includes("async"),
      isGenerator: false,
      params:
        kind === "named"
          ? match[2]
              .split(",")
              .map((parameter) => parameter.trim())
              .filter(Boolean)
          : [],
      bodyStmts,
      parent: { kind: "module", name: null },
      enclosingFn: null,
      depth: 0,
    };
    if (shouldIncludeFn(fn, config)) functions.push(fn);
  }

  for (const match of source.matchAll(functionPattern)) addFunction(match, "named");
  for (const match of source.matchAll(arrowPattern)) addFunction(match, "arrow");
  return functions;
}

function withoutOuterBraces(bodyText) {
  const start = bodyText.indexOf("{");
  const end = bodyText.lastIndexOf("}");
  return start >= 0 && end > start ? bodyText.slice(start + 1, end) : bodyText;
}

export function segmentFallback(bodyText) {
  const statements = [];
  let current = "";
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let templateDepth = 0;
  let inString = false;
  let stringCharacter = "";
  let inLineComment = false;
  let inBlockComment = false;

  const continuationTokens = new Set([
    ",",
    "=>",
    "+",
    "-",
    "*",
    "/",
    "%",
    "&&",
    "||",
    "??",
    "?",
    ":",
    "(",
    "[",
    "{",
    "|",
    "&",
    "=",
  ]);
  const statementStarters = new Set([
    "const",
    "let",
    "var",
    "return",
    "if",
    "for",
    "while",
    "try",
    "throw",
    "switch",
    "break",
    "continue",
    "do",
    "class",
    "function",
  ]);

  function atDepthZero() {
    return braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateDepth === 0;
  }

  function flushStatement() {
    const trimmed = current.trim();
    if (trimmed && trimmed !== "{" && trimmed !== "}") statements.push(trimmed);
    current = "";
  }

  let index = 0;
  while (index < bodyText.length) {
    const character = bodyText[index];
    const next = bodyText[index + 1] ?? "";

    if (inLineComment) {
      if (character === "\n") inLineComment = false;
      index += 1;
      continue;
    }
    if (inBlockComment) {
      if (character === "*" && next === "/") {
        inBlockComment = false;
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    if (inString) {
      if (stringCharacter === "`") {
        if (character === "`") {
          inString = false;
          current += character;
        } else if (character === "$" && next === "{") {
          templateDepth += 1;
          current += character + next;
          index += 2;
          continue;
        } else {
          current += character;
        }
      } else {
        if (character === stringCharacter && bodyText[index - 1] !== "\\") {
          inString = false;
        }
        current += character;
      }
      index += 1;
      continue;
    }

    if (character === "/" && next === "/") {
      inLineComment = true;
      index += 2;
      continue;
    }
    if (character === "/" && next === "*") {
      inBlockComment = true;
      index += 2;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      inString = true;
      stringCharacter = character;
      current += character;
      index += 1;
      continue;
    }
    if (character === "{") {
      braceDepth += 1;
      current += character;
      index += 1;
      continue;
    }
    if (character === "}") {
      if (templateDepth > 0) {
        templateDepth -= 1;
        current += character;
        index += 1;
        continue;
      }
      braceDepth -= 1;
      current += character;
      if (atDepthZero() && braceDepth < 0) braceDepth = 0;
      index += 1;
      continue;
    }
    if (character === "(") {
      parenDepth += 1;
      current += character;
      index += 1;
      continue;
    }
    if (character === ")") {
      parenDepth -= 1;
      current += character;
      index += 1;
      continue;
    }
    if (character === "[") {
      bracketDepth += 1;
      current += character;
      index += 1;
      continue;
    }
    if (character === "]") {
      bracketDepth -= 1;
      current += character;
      index += 1;
      continue;
    }

    if (character === ";" && atDepthZero()) {
      current += character;
      flushStatement();
      index += 1;
      continue;
    }

    if (character === "\n" && atDepthZero()) {
      const trimmed = current.trimEnd();
      const lastToken = trimmed.split(/\s+/).pop() ?? "";
      const isContinuation = continuationTokens.has(lastToken) || trimmed.endsWith("=>");
      if (!isContinuation && trimmed.length > 0) {
        let nextIndex = index + 1;
        while (nextIndex < bodyText.length && /[ \t]/.test(bodyText[nextIndex])) {
          nextIndex += 1;
        }
        const nextLine = bodyText.slice(nextIndex).trimStart();
        if (nextLine.startsWith(".")) {
          current += character;
          index += 1;
          continue;
        }
        const nextWord = bodyText.slice(nextIndex).match(/^([a-z_$][\w$]*)/)?.[1] ?? "";
        if (statementStarters.has(nextWord)) {
          flushStatement();
          index += 1;
          continue;
        }
      }
      current += character;
      index += 1;
      continue;
    }

    current += character;
    index += 1;
  }

  if (current.trim()) flushStatement();
  return statements;
}
