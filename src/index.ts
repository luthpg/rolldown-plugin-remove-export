export type OnMissingBehavior = 'warn' | 'error' | 'ignore';

export interface RemoveExportPluginOptions {
  /**
   * Specific output chunk file name to target (relative to the output directory, e.g. `'out.js'`).
   * When omitted, all entry chunks in the bundle are processed automatically.
   */
  target?: string;
  /**
   * Action to take when the specified `target` chunk (or any entry chunk when `target` is omitted)
   * is not found in `outputBundle`.
   * @default 'warn'
   */
  onMissing?: OnMissingBehavior;
}

export interface RemoveExportPlugin {
  name: 'remove-export';
  generateBundle(
    this: unknown,
    outputOptions: unknown,
    outputBundle: Record<string, unknown>,
  ): void;
}

interface AstNode {
  type?: string;
  start?: number;
  end?: number;
  declaration?: unknown;
  source?: unknown;
}

interface ProgramNode {
  body?: ReadonlyArray<AstNode>;
}

interface OutputChunkLike {
  type?: unknown;
  isEntry?: unknown;
  code: string;
}

const IDENT = '[\\p{ID_Start}$_][\\p{ID_Continue}$\\u200C\\u200D]*';
const STR = `(?:"(?:\\\\.|[^"\\\\\\r\\n])*"|'(?:\\\\.|[^'\\\\\\r\\n])*')`;
const SPECIFIER = `(?:${IDENT}(?:\\s+as(?:\\s+${IDENT}|\\s*${STR}))?|${STR}(?:\\s+as(?:\\s+${IDENT}|\\s*${STR}))?)`;
const EXPORT_NAMED_DECL_STICKY_RE = new RegExp(
  `export\\s*\\{\\s*(?:${SPECIFIER}(?:\\s*,\\s*${SPECIFIER})*\\s*,?\\s*)?\\}\\s*;?`,
  'uy',
);

function getParseFn(
  context: unknown,
): ((input: string) => ProgramNode) | undefined {
  if (
    typeof context === 'object' &&
    context !== null &&
    'parse' in context &&
    typeof (context as { parse?: unknown }).parse === 'function'
  ) {
    return (input: string) =>
      (context as { parse: (code: string) => ProgramNode }).parse(input);
  }
  return undefined;
}

function reportMissing(
  context: unknown,
  message: string,
  onMissing: OnMissingBehavior,
): void {
  if (onMissing === 'ignore') {
    return;
  }
  if (onMissing === 'error') {
    if (
      typeof context === 'object' &&
      context !== null &&
      'error' in context &&
      typeof (context as { error?: unknown }).error === 'function'
    ) {
      (context as { error: (msg: string) => never }).error(message);
      return;
    }
    throw new Error(message);
  }
  if (
    typeof context === 'object' &&
    context !== null &&
    'warn' in context &&
    typeof (context as { warn?: unknown }).warn === 'function'
  ) {
    (context as { warn: (msg: string) => void }).warn(message);
    return;
  }
  (
    globalThis as { console?: { warn?: (msg: string) => void } }
  ).console?.warn?.(message);
}

function removeExportRange(code: string, start: number, end: number): string {
  let removeStart = start;
  let removeEnd = end;
  let lineStart = removeStart;
  while (
    lineStart > 0 &&
    (code[lineStart - 1] === ' ' || code[lineStart - 1] === '\t')
  ) {
    lineStart--;
  }
  if (lineStart > 0 && code[lineStart - 1] === '\n') {
    removeStart =
      lineStart - (lineStart >= 2 && code[lineStart - 2] === '\r' ? 2 : 1);
  } else if (lineStart === 0) {
    removeStart = 0;
    if (code[removeEnd] === '\r' && code[removeEnd + 1] === '\n') {
      removeEnd += 2;
    } else if (code[removeEnd] === '\n') {
      removeEnd += 1;
    }
  }
  return code.slice(0, removeStart) + code.slice(removeEnd);
}

function isValidStatementStart(code: string, idx: number): boolean {
  let i = idx - 1;
  while (i >= 0 && (code[i] === ' ' || code[i] === '\t')) {
    i--;
  }
  if (i < 0) {
    return true;
  }
  const ch = code[i];
  if (ch === '\n' || ch === '\r' || ch === ';' || ch === '}') {
    return true;
  }
  return ch === '/' && i > 0 && code[i - 1] === '*';
}

function findCodeEndBeforeTrailingTrivia(code: string): number {
  let end = code.length;
  while (end > 0) {
    while (end > 0 && /\s/.test(code[end - 1])) {
      end--;
    }
    if (end === 0) {
      return 0;
    }
    const lineStart = code.lastIndexOf('\n', end - 1) + 1;
    const trimmedLine = code.slice(lineStart, end).trimStart();
    if (trimmedLine.startsWith('//# sourceMappingURL=')) {
      end = lineStart;
      continue;
    }
    if (end >= 2 && code[end - 2] === '*' && code[end - 1] === '/') {
      const commentStart = code.lastIndexOf('/*', end - 2);
      if (commentStart !== -1 && isValidStatementStart(code, commentStart)) {
        end = commentStart;
        continue;
      }
    }
    break;
  }
  return end;
}

function removeSingleTrailingExportByScan(code: string): string {
  const end = findCodeEndBeforeTrailingTrivia(code);
  let checkEnd = end;
  if (checkEnd > 0 && code[checkEnd - 1] === ';') {
    checkEnd--;
    while (checkEnd > 0 && /\s/.test(code[checkEnd - 1])) {
      checkEnd--;
    }
  }
  if (checkEnd <= 0 || code[checkEnd - 1] !== '}') {
    return code;
  }

  let searchFrom = checkEnd;
  while (searchFrom >= 0) {
    const idx = code.lastIndexOf('export', searchFrom);
    if (idx === -1) {
      return code;
    }
    if (isValidStatementStart(code, idx)) {
      EXPORT_NAMED_DECL_STICKY_RE.lastIndex = idx;
      const match = EXPORT_NAMED_DECL_STICKY_RE.exec(code);
      if (match && idx + match[0].length === end) {
        return removeExportRange(code, idx, end);
      }
    }
    searchFrom = idx - 1;
  }
  return code;
}

function removeTrailingExportsByScan(code: string): string {
  let current = code;
  while (true) {
    const next = removeSingleTrailingExportByScan(current);
    if (next === current) {
      return current;
    }
    current = next;
  }
}

function isLocalNamedExport(
  node: AstNode,
): node is AstNode & { start: number; end: number } {
  return (
    node.type === 'ExportNamedDeclaration' &&
    node.declaration == null &&
    node.source == null &&
    typeof node.start === 'number' &&
    typeof node.end === 'number'
  );
}

function removeTrailingExport(
  code: string,
  parse?: (input: string) => ProgramNode,
): string {
  if (parse) {
    try {
      const ast = parse(code);
      const body = ast.body;
      if (!body || body.length === 0) {
        return code;
      }
      let result = code;
      for (let i = body.length - 1; i >= 0; i--) {
        const node = body[i];
        if (!isLocalNamedExport(node)) {
          break;
        }
        result = removeExportRange(result, node.start, node.end);
      }
      return result;
    } catch {
      return removeTrailingExportsByScan(code);
    }
  }
  return removeTrailingExportsByScan(code);
}

const ESM_FORMATS = new Set(['es', 'esm', 'module']);

function isNonEsmOutput(outputOptions: unknown): boolean {
  if (
    typeof outputOptions === 'object' &&
    outputOptions !== null &&
    'format' in outputOptions &&
    typeof (outputOptions as { format?: unknown }).format === 'string'
  ) {
    return !ESM_FORMATS.has((outputOptions as { format: string }).format);
  }
  return false;
}

function isOutputChunkLike(value: unknown): value is OutputChunkLike {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { type?: unknown; code?: unknown };
  if (typeof candidate.code !== 'string') {
    return false;
  }
  return candidate.type === undefined || candidate.type === 'chunk';
}

export const removeExportPlugin = (
  options: RemoveExportPluginOptions = {},
): RemoveExportPlugin => {
  const { target, onMissing = 'warn' } = options;

  return {
    name: 'remove-export',
    generateBundle(outputOptions, outputBundle) {
      if (isNonEsmOutput(outputOptions)) {
        return;
      }

      const parse = getParseFn(this);

      if (target !== undefined) {
        const chunk = Object.hasOwn(outputBundle, target)
          ? outputBundle[target]
          : undefined;
        if (!isOutputChunkLike(chunk)) {
          reportMissing(this, `chunk not found: ${target}`, onMissing);
          return;
        }
        chunk.code = removeTrailingExport(chunk.code, parse);
        return;
      }

      const targets = Object.values(outputBundle).filter(
        (entry): entry is OutputChunkLike =>
          isOutputChunkLike(entry) && entry.isEntry !== false,
      );

      if (targets.length === 0) {
        reportMissing(this, 'no entry chunk found in output bundle', onMissing);
        return;
      }

      for (const chunk of targets) {
        chunk.code = removeTrailingExport(chunk.code, parse);
      }
    },
  };
};
