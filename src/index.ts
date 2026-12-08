export interface RemoveExportPlugin {
  name: 'remove-export';
  generateBundle(
    this: unknown,
    outputOptions: unknown,
    outputBundle: Record<string, unknown>,
  ): void;
}

interface ProgramNode {
  body?: ReadonlyArray<{
    type?: string;
    start?: number;
    end?: number;
    declaration?: unknown;
    source?: unknown;
  }>;
}

const IDENT = '[\\p{ID_Start}$_][\\p{ID_Continue}$\\u200C\\u200D]*';
const STR = `(?:"(?:\\\\.|[^"\\\\\\r\\n])*"|'(?:\\\\.|[^'\\\\\\r\\n])*')`;
const SPECIFIER = `(?:${IDENT}(?:\\s+as(?:\\s+${IDENT}|\\s*${STR}))?|${STR}(?:\\s*as(?:\\s+${IDENT}|\\s*${STR}))?)`;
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

function removeExportRange(code: string, start: number, end: number): string {
  let removeStart = start;
  let removeEnd = end;
  if (removeStart > 0 && code[removeStart - 1] === '\n') {
    removeStart -= removeStart >= 2 && code[removeStart - 2] === '\r' ? 2 : 1;
  } else if (removeStart === 0) {
    if (code[removeEnd] === '\r' && code[removeEnd + 1] === '\n') {
      removeEnd += 2;
    } else if (code[removeEnd] === '\n') {
      removeEnd += 1;
    }
  }
  return code.slice(0, removeStart) + code.slice(removeEnd);
}

function findCodeEndBeforeTrailingTrivia(code: string): number {
  let end = code.length;
  while (end > 0 && /\s/.test(code[end - 1])) {
    end--;
  }
  const lineStart = code.lastIndexOf('\n', end - 1) + 1;
  if (code.slice(lineStart, end).startsWith('//# sourceMappingURL=')) {
    end = lineStart;
    while (end > 0 && /\s/.test(code[end - 1])) {
      end--;
    }
  }
  return end;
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

function removeTrailingExportByScan(code: string): string {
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

function removeTrailingExport(
  code: string,
  parse?: (input: string) => ProgramNode,
): string {
  if (parse) {
    const ast = parse(code);
    const lastNode = ast.body?.[ast.body.length - 1];
    if (
      lastNode &&
      lastNode.type === 'ExportNamedDeclaration' &&
      lastNode.declaration == null &&
      lastNode.source == null &&
      typeof lastNode.start === 'number' &&
      typeof lastNode.end === 'number'
    ) {
      return removeExportRange(code, lastNode.start, lastNode.end);
    }
    return code;
  }
  return removeTrailingExportByScan(code);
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

export const removeExportPlugin = (
  outputFileName: string,
): RemoveExportPlugin => ({
  name: 'remove-export',
  generateBundle(outputOptions, outputBundle) {
    if (isNonEsmOutput(outputOptions)) {
      return;
    }
    const chunk = outputBundle[outputFileName];
    if (
      typeof chunk !== 'object' ||
      chunk === null ||
      !('code' in chunk) ||
      typeof (chunk as { code?: unknown }).code !== 'string'
    ) {
      console.error(`chunk not found: ${outputFileName}`);
      return;
    }
    const target = chunk as { code: string };
    target.code = removeTrailingExport(target.code, getParseFn(this));
  },
});
