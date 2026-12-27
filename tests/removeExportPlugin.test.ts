import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type OutputChunk,
  type Plugin,
  type RolldownPlugin,
  rolldown,
} from 'rolldown';
import { type Plugin as RollupPlugin, rollup } from 'rollup';
import { describe, expect, it, vi } from 'vitest';
import {
  type OnMissingBehavior,
  type RemoveExportPlugin,
  type RemoveExportPluginOptions,
  removeExportPlugin,
} from '../src/index.js';

const VLQ_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VLQ_MAP = new Map(VLQ_CHARS.split('').map((ch, idx) => [ch, idx]));

interface DecodedMapping {
  generatedLine: number;
  generatedColumn: number;
  sourceIndex: number;
  originalLine: number;
  originalColumn: number;
}

function decodeVlqMappings(mappings: string): DecodedMapping[] {
  const result: DecodedMapping[] = [];
  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;

  const lines = mappings.split(';');
  for (let generatedLine = 0; generatedLine < lines.length; generatedLine++) {
    const line = lines[generatedLine];
    if (!line) continue;
    let generatedColumn = 0;

    for (const segment of line.split(',')) {
      if (!segment) continue;
      const values: number[] = [];
      let i = 0;
      while (i < segment.length) {
        let value = 0;
        let shift = 0;
        let continuation = true;
        while (continuation) {
          const digit = VLQ_MAP.get(segment[i++]);
          if (digit === undefined) {
            throw new Error(`Invalid VLQ char in segment: ${segment}`);
          }
          continuation = (digit & 32) !== 0;
          value += (digit & 31) << shift;
          shift += 5;
        }
        const isNegative = (value & 1) === 1;
        const shifted = value >> 1;
        values.push(isNegative ? -shifted : shifted);
      }

      generatedColumn += values[0];
      if (values.length >= 4) {
        sourceIndex += values[1];
        originalLine += values[2];
        originalColumn += values[3];
        result.push({
          generatedLine,
          generatedColumn,
          sourceIndex,
          originalLine,
          originalColumn,
        });
      }
    }
  }
  return result;
}

function createVirtualPlugin(modules: Record<string, string>) {
  return {
    name: 'virtual-modules',
    resolveId(id: string) {
      if (Object.hasOwn(modules, id)) return id;
    },
    load(id: string) {
      if (Object.hasOwn(modules, id)) return modules[id];
    },
  };
}

describe('removeExportPlugin', () => {
  it('ゼロコンフィグでモック outputBundle の末尾 export を削除し、Rolldown/Rollup の型と互換性がある', () => {
    const codeBefore = `const a = 1;\n//#endregion\nexport { a };`;
    const chunk: OutputChunk = {
      type: 'chunk',
      isEntry: true,
      code: codeBefore,
      fileName: 'out.js',
    } as any;
    const outputBundle = { 'out.js': chunk };

    const plugin: RemoveExportPlugin = removeExportPlugin();
    const rolldownPlugin: Plugin = plugin;
    const rolldownPluginUnion: RolldownPlugin = plugin;
    const rollupPlugin: RollupPlugin = plugin;
    expect(rolldownPlugin.name).toBe('remove-export');
    expect(rolldownPluginUnion.name).toBe('remove-export');
    expect(rollupPlugin.name).toBe('remove-export');

    plugin.generateBundle({}, outputBundle);

    expect(chunk.code).not.toContain('export { a }');
    expect(chunk.code).toContain('const a = 1;');
  });

  it('Rolldown 1.x のバンドル出力から引数なしで末尾の export を削除する', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        createVirtualPlugin({
          'virtual:entry':
            'export function myFunction() { console.log("Hello, world!"); }',
        }),
        removeExportPlugin(),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: 'out.js',
    });

    expect(output[0].code).toContain('function myFunction()');
    expect(output[0].code).not.toContain('export {');
  });

  it('複数エントリ・共有チャンク構成でエントリチャンクのみ export を削除し、共有チャンクの export は保持する', async () => {
    const bundle = await rolldown({
      input: {
        entryA: 'virtual:a',
        entryB: 'virtual:b',
      },
      plugins: [
        createVirtualPlugin({
          'virtual:shared': 'export function sharedHelper() { return 42; }',
          'virtual:a':
            'import { sharedHelper } from "virtual:shared"; export function runA() { return sharedHelper(); }',
          'virtual:b':
            'import { sharedHelper } from "virtual:shared"; export function runB() { return sharedHelper() + 1; }',
        }),
        removeExportPlugin(),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: '[name].js',
      chunkFileNames: 'shared-[name].js',
    });

    const entryChunks = output.filter(
      (item): item is OutputChunk => item.type === 'chunk' && item.isEntry,
    );
    const sharedChunks = output.filter(
      (item): item is OutputChunk => item.type === 'chunk' && !item.isEntry,
    );

    expect(entryChunks).toHaveLength(2);
    for (const chunk of entryChunks) {
      expect(chunk.code).not.toMatch(/export\s*\{/);
    }
    expect(sharedChunks.length).toBeGreaterThanOrEqual(1);
    for (const chunk of sharedChunks) {
      expect(chunk.code).toMatch(/export\s*\{/);
    }
  });

  it('target オプションを指定した場合は該当チャンクのみ export を削除する', async () => {
    const bundle = await rolldown({
      input: {
        entryA: 'virtual:a',
        entryB: 'virtual:b',
      },
      plugins: [
        createVirtualPlugin({
          'virtual:a': 'export function runA() { return 1; }',
          'virtual:b': 'export function runB() { return 2; }',
        }),
        removeExportPlugin({ target: 'entryA.js' }),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: '[name].js',
    });

    const chunkA = output.find((item) => item.fileName === 'entryA.js') as
      | OutputChunk
      | undefined;
    const chunkB = output.find((item) => item.fileName === 'entryB.js') as
      | OutputChunk
      | undefined;

    expect(chunkA?.code).toContain('function runA()');
    expect(chunkA?.code).not.toMatch(/export\s*\{/);
    expect(chunkB?.code).toMatch(/export\s*\{/);
  });

  it('minify: true のバンドル出力から末尾の export を削除する', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        createVirtualPlugin({
          'virtual:entry':
            'export function foo() { return 1; } export const bar = 2;',
        }),
        removeExportPlugin(),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: 'out.js',
      minify: true,
    });

    expect(output[0].code).toContain('return 1');
    expect(output[0].code).not.toMatch(/export\s*\{/);
  });

  it('sourcemap: true / inline（通常・minify）で sourceMappingURL と SourceMap v3 JSON・VLQ マッピング整合性を保持する', async () => {
    const source = [
      'export function alpha(x) {',
      '  const value = x + 10;',
      '  return value * 2;',
      '}',
      'export function beta(y) {',
      '  return alpha(y) + 1;',
      '}',
    ].join('\n');

    for (const minify of [false, true]) {
      for (const sourcemap of [true, 'inline'] as const) {
        const baselineBundle = await rolldown({
          input: 'virtual:entry',
          plugins: [createVirtualPlugin({ 'virtual:entry': source })],
        });
        const baseline = await baselineBundle.generate({
          entryFileNames: 'out.js',
          minify,
          sourcemap,
        });

        const pluginBundle = await rolldown({
          input: 'virtual:entry',
          plugins: [
            createVirtualPlugin({ 'virtual:entry': source }),
            removeExportPlugin(),
          ],
        });
        const actual = await pluginBundle.generate({
          entryFileNames: 'out.js',
          minify,
          sourcemap,
        });

        const actualChunk = actual.output[0];
        const baselineChunk = baseline.output[0];
        expect(actualChunk.code).not.toMatch(/export\s*\{/);

        let rawMap: {
          version: number;
          sources: string[];
          mappings: string;
        };
        let baselineMap: {
          version: number;
          sources: string[];
          mappings: string;
        };

        if (sourcemap === true) {
          expect(actualChunk.code).toContain('//# sourceMappingURL=out.js.map');
          const mapAsset = actual.output.find(
            (item) => item.fileName === 'out.js.map',
          );
          const baseMapAsset = baseline.output.find(
            (item) => item.fileName === 'out.js.map',
          );
          expect(mapAsset?.type).toBe('asset');
          rawMap = JSON.parse(String((mapAsset as { source: string }).source));
          baselineMap = JSON.parse(
            String((baseMapAsset as { source: string }).source),
          );
        } else {
          const match = actualChunk.code.match(
            /\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,([A-Za-z0-9+/=]+)/,
          );
          const baseMatch = baselineChunk.code.match(
            /\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,([A-Za-z0-9+/=]+)/,
          );
          expect(match).not.toBeNull();
          expect(baseMatch).not.toBeNull();
          rawMap = JSON.parse(
            Buffer.from(match?.[1] ?? '', 'base64').toString('utf8'),
          );
          baselineMap = JSON.parse(
            Buffer.from(baseMatch?.[1] ?? '', 'base64').toString('utf8'),
          );
        }

        expect(rawMap.version).toBe(3);
        expect(rawMap.sources.length).toBeGreaterThan(0);

        const actualMappings = decodeVlqMappings(rawMap.mappings);
        const baselineMappings = decodeVlqMappings(baselineMap.mappings);
        expect(actualMappings.length).toBeGreaterThan(0);
        expect(actualMappings).toEqual(baselineMappings);

        // 末尾の export 削除後も全関数本体のマッピング位置が生成コード範囲内に一致していること
        const actualLines = actualChunk.code.split('\n');
        const firstBodyMapping = actualMappings.find(
          (m) => m.originalLine === 1,
        );
        expect(firstBodyMapping).toBeDefined();
        expect(
          actualLines[firstBodyMapping?.generatedLine ?? 0]?.length,
        ).toBeGreaterThan(firstBodyMapping?.generatedColumn ?? 0);
      }
    }
  });

  it('文字列中の "export {" を破損せず末尾の export 宣言のみ削除する（通常・minify・Rolldown実バンドル）', async () => {
    for (const minify of [false, true]) {
      const bundle = await rolldown({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({
            'virtual:entry': 'export const msg = "こんにちは🚀export {";',
          }),
          removeExportPlugin(),
        ],
      });
      const { output } = await bundle.generate({
        entryFileNames: 'out.js',
        minify,
      });

      expect(output[0].code).toContain('こんにちは🚀export {');
      expect(output[0].code).not.toMatch(/export\s*\{[^}]*msg/);
      expect(() => new Function(output[0].code)).not.toThrow();
    }
  });

  it('引用符付き export 名に "}" を含む場合も削除する（通常・minify・Rolldown実バンドル）', async () => {
    for (const minify of [false, true]) {
      const bundle = await rolldown({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({
            'virtual:entry': 'const foo = 1; export { foo as "a}b" };',
          }),
          removeExportPlugin(),
        ],
      });
      const { output } = await bundle.generate({
        entryFileNames: 'out.js',
        minify,
      });

      expect(output[0].code).not.toContain('export');
      expect(() => new Function(output[0].code)).not.toThrow();
    }
  });

  it('末尾のライセンスコメント（footer 含む）と隣接する export をコメント非破壊で削除する', async () => {
    for (const minify of [false, true]) {
      const bundle = await rolldown({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({
            'virtual:entry':
              '/*! @license MIT */\nexport function hello() { return "hi"; }',
          }),
          removeExportPlugin(),
        ],
      });
      const { output } = await bundle.generate({
        entryFileNames: 'out.js',
        footer: '/*! @license Footer */',
        minify,
      });

      expect(output[0].code).toContain('@license MIT');
      expect(output[0].code).toContain('@license Footer');
      expect(output[0].code).not.toMatch(/export\s*\{/);
      expect(() => new Function(output[0].code)).not.toThrow();
    }
  });

  it('連続する複数の末尾 export 文を AST 経路・フォールバック経路ともにすべて削除する', () => {
    const astBundle = {
      'out.js': {
        type: 'chunk',
        isEntry: true,
        code: 'const a = 1;\nconst b = 2;\nexport { a };\nexport { b };\n',
      },
    };
    const plugin = removeExportPlugin();
    // 簡易 AST モック（Rolldown/Rollup の this.parse と同じ構造）
    const mockContext = {
      parse(code: string) {
        const idx1 = code.indexOf('export { a };');
        const idx2 = code.indexOf('export { b };');
        return {
          body: [
            { type: 'VariableDeclaration', start: 0, end: 12 },
            { type: 'VariableDeclaration', start: 13, end: 25 },
            {
              type: 'ExportNamedDeclaration',
              start: idx1,
              end: idx1 + 'export { a };'.length,
              declaration: null,
              source: null,
            },
            {
              type: 'ExportNamedDeclaration',
              start: idx2,
              end: idx2 + 'export { b };'.length,
              declaration: null,
              source: null,
            },
          ],
        };
      },
    };
    plugin.generateBundle.call(mockContext, {}, astBundle);
    expect(astBundle['out.js'].code).toBe('const a = 1;\nconst b = 2;\n');

    // フォールバック経路（通常 & minify & ライセンスコメント隣接）
    const scanCases = [
      {
        input: 'const a = 1;\nconst b = 2;\nexport { a };\nexport { b };\n',
        expected: 'const a = 1;\nconst b = 2;\n',
      },
      {
        input: 'const a=1,b=2;export{a};export{b};',
        expected: 'const a=1,b=2;',
      },
      {
        input: 'const a = 1;\n  export { a };\n',
        expected: 'const a = 1;\n',
      },
      {
        input: 'const a = 1;\n/*! @license MIT */\nexport { a };',
        expected: 'const a = 1;\n/*! @license MIT */',
      },
      {
        input: 'const msg = `\nexport { fake };\n/*`;\nconst regex = /x*/',
        expected: 'const msg = `\nexport { fake };\n/*`;\nconst regex = /x*/',
      },
    ];
    for (const { input, expected } of scanCases) {
      const chunk = { code: input };
      plugin.generateBundle({}, { 'out.js': chunk });
      expect(chunk.code).toBe(expected);
    }
  });

  it('再エクスポート（export ... from）や export default は誤って削除しない', () => {
    const plugin = removeExportPlugin();
    const cases = [
      {
        code: 'export { foo } from "./dep.js";',
        node: {
          type: 'ExportNamedDeclaration',
          start: 0,
          end: 31,
          declaration: null,
          source: { type: 'Literal', value: './dep.js' },
        },
      },
      {
        code: 'export * from "./dep.js";',
        node: {
          type: 'ExportAllDeclaration',
          start: 0,
          end: 25,
          source: { type: 'Literal', value: './dep.js' },
        },
      },
      {
        code: 'export default function main() {}',
        node: {
          type: 'ExportDefaultDeclaration',
          start: 0,
          end: 33,
        },
      },
    ];

    for (const { code, node } of cases) {
      const chunk = { type: 'chunk', isEntry: true, code };
      const ctx = {
        parse: () => ({ body: [node] }),
      };
      plugin.generateBundle.call(ctx, {}, { 'out.js': chunk });
      expect(chunk.code).toBe(code);
    }
  });

  it('this.parse が例外を投げた場合はフォールバックスキャナで安全に export を削除する', () => {
    const chunk = {
      type: 'chunk',
      isEntry: true,
      code: 'const a = 1;\nexport { a };\n',
    };
    const ctx = {
      parse() {
        throw new SyntaxError('Unexpected token');
      },
    };
    const plugin = removeExportPlugin();
    plugin.generateBundle.call(ctx, {}, { 'out.js': chunk });
    expect(chunk.code).toBe('const a = 1;\n');
  });

  it('フォールバック経路でも文字列中の "export {" や旧 //#endregion 形式を保持して末尾 export を削除する', () => {
    const cases = [
      {
        input: 'const msg = "export {";\nexport { msg };',
        expected: 'const msg = "export {";',
      },
      {
        input: 'const msg = "export {";export{msg};',
        expected: 'const msg = "export {";',
      },
      {
        input: 'const msg = "export {";\n//#endregion\nexport { msg };',
        expected: 'const msg = "export {";\n//#endregion',
      },
      {
        input: 'const msg = "export { fake };";\nexport { msg };\n',
        expected: 'const msg = "export { fake };";\n',
      },
      {
        input: 'const foo = 1;\nexport { foo as "a}b" };\n',
        expected: 'const foo = 1;\n',
      },
      {
        input:
          'const foo = 1;\nexport { foo as "a\\"b}c", foo as \'d\\\'e}f\' };',
        expected: 'const foo = 1;',
      },
      {
        input: 'const x = 1;\n// export { x };',
        expected: 'const x = 1;\n// export { x };',
      },
    ];

    for (const { input, expected } of cases) {
      const chunk: OutputChunk = {
        code: input,
        fileName: 'out.js',
      } as any;
      const plugin = removeExportPlugin({ target: 'out.js' });
      plugin.generateBundle({}, { 'out.js': chunk });
      expect(chunk.code).toBe(expected);
    }
  });

  it('非ESM出力（例: CJS + トップレベル return）は解析せずそのまま通過させる', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        createVirtualPlugin({ 'virtual:entry': 'export const a = 1;' }),
        removeExportPlugin(),
      ],
    });
    const { output } = await bundle.generate({
      format: 'cjs',
      footer: 'return;',
      entryFileNames: 'out.js',
    });

    expect(output[0].code).toContain('exports.a = a;');
    expect(output[0].code).toContain('return;');
  });

  describe('onMissing オプションと PluginContext 連携', () => {
    it('デフォルト（warn）では Rolldown の onwarn に警告が渡り console.error は呼ばれない', async () => {
      const warnings: string[] = [];
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const bundle = await rolldown({
        input: 'virtual:entry',
        onwarn(warning) {
          warnings.push(warning.message);
        },
        plugins: [
          createVirtualPlugin({
            'virtual:entry': 'export function foo() { return 1; }',
          }),
          removeExportPlugin({ target: 'missing.js' }),
        ],
      });
      const { output } = await bundle.generate({ entryFileNames: 'out.js' });

      expect(
        warnings.some((m) => m.includes('chunk not found: missing.js')),
      ).toBe(true);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(output[0].code).toContain('export {');
      errorSpy.mockRestore();
    });

    it('onMissing: "error" では Rolldown のビルドが失敗する', async () => {
      const bundle = await rolldown({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({
            'virtual:entry': 'export function foo() { return 1; }',
          }),
          removeExportPlugin({ target: 'missing.js', onMissing: 'error' }),
        ],
      });

      await expect(
        bundle.generate({ entryFileNames: 'out.js' }),
      ).rejects.toThrow(/chunk not found: missing\.js/);
    });

    it('onMissing: "ignore" では警告もエラーも出さず通過する', async () => {
      const warnings: string[] = [];
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const bundle = await rolldown({
        input: 'virtual:entry',
        onwarn(warning) {
          warnings.push(warning.message);
        },
        plugins: [
          createVirtualPlugin({
            'virtual:entry': 'export function foo() { return 1; }',
          }),
          removeExportPlugin({ target: 'missing.js', onMissing: 'ignore' }),
        ],
      });
      await bundle.generate({ entryFileNames: 'out.js' });

      expect(warnings).toHaveLength(0);
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('バンドラコンテキスト外およびプロトタイプキー指定・空バンドル時も onMissing に従って動作する', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // デフォルト（warn）+ target 未発見
      removeExportPlugin({ target: 'missing.js' }).generateBundle({}, {});
      expect(warnSpy).toHaveBeenCalledWith('chunk not found: missing.js');

      // プロトタイプ上のキー（toString）を誤検出しない
      warnSpy.mockClear();
      removeExportPlugin({ target: 'toString' }).generateBundle({}, {});
      expect(warnSpy).toHaveBeenCalledWith('chunk not found: toString');

      // target 省略時、エントリチャンクが 0 件（アセットのみ）
      warnSpy.mockClear();
      removeExportPlugin().generateBundle(
        {},
        { 'style.css': { type: 'asset', source: 'body{}' } },
      );
      expect(warnSpy).toHaveBeenCalledWith(
        'no entry chunk found in output bundle',
      );

      // error フォールバック
      const errorOptions: RemoveExportPluginOptions = {
        target: 'missing.js',
        onMissing: 'error' satisfies OnMissingBehavior,
      };
      expect(() =>
        removeExportPlugin(errorOptions).generateBundle({}, {}),
      ).toThrow('chunk not found: missing.js');

      // ignore
      warnSpy.mockClear();
      removeExportPlugin({ onMissing: 'ignore' }).generateBundle({}, {});
      expect(warnSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });
  });

  describe('Rollup 互換テスト', () => {
    it('Rollup 実バンドルでゼロコンフィグ・sourcemap（true / inline）の VLQ 整合性を保持して export を削除する', async () => {
      const source = [
        'export function greet(name) {',
        '  const message = "Hello, " + name;',
        '  return message;',
        '}',
      ].join('\n');

      for (const sourcemap of [true, 'inline'] as const) {
        const baselineBundle = await rollup({
          input: 'virtual:entry',
          plugins: [createVirtualPlugin({ 'virtual:entry': source })],
        });
        const baseline = await baselineBundle.generate({
          format: 'es',
          entryFileNames: 'out.js',
          sourcemap,
        });

        const bundle = await rollup({
          input: 'virtual:entry',
          plugins: [
            createVirtualPlugin({ 'virtual:entry': source }),
            removeExportPlugin(),
          ],
        });
        const { output } = await bundle.generate({
          format: 'es',
          entryFileNames: 'out.js',
          sourcemap,
        });

        const chunk = output[0];
        const baselineChunk = baseline.output[0];
        expect(chunk.code).toContain('function greet(name)');
        expect(chunk.code).not.toMatch(/export\s*\{/);
        expect(() => new Function(chunk.code)).not.toThrow();

        if (sourcemap === true) {
          expect(chunk.code).toContain('//# sourceMappingURL=out.js.map');
          expect(chunk.map?.version).toBe(3);
          expect(decodeVlqMappings(chunk.map?.mappings ?? '')).toEqual(
            decodeVlqMappings(baselineChunk.map?.mappings ?? ''),
          );
        } else {
          const match = chunk.code.match(
            /\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,([A-Za-z0-9+/=]+)/,
          );
          const baseMatch = baselineChunk.code.match(
            /\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,([A-Za-z0-9+/=]+)/,
          );
          expect(match).not.toBeNull();
          expect(baseMatch).not.toBeNull();
          const map = JSON.parse(
            Buffer.from(match?.[1] ?? '', 'base64').toString('utf8'),
          ) as { version: number; mappings: string };
          const baseMap = JSON.parse(
            Buffer.from(baseMatch?.[1] ?? '', 'base64').toString('utf8'),
          ) as { version: number; mappings: string };
          expect(map.version).toBe(3);
          expect(decodeVlqMappings(map.mappings)).toEqual(
            decodeVlqMappings(baseMap.mappings),
          );
        }
      }
    });

    it('Rollup 複数エントリ・共有チャンク構成でエントリチャンクのみ削除し、target 絞り込みも動作する', async () => {
      const modules = {
        'virtual:shared': 'export function sharedHelper() { return 42; }',
        'virtual:a':
          'import { sharedHelper } from "virtual:shared"; export function runA() { return sharedHelper(); }',
        'virtual:b':
          'import { sharedHelper } from "virtual:shared"; export function runB() { return sharedHelper() + 1; }',
      };

      const zeroConfigBundle = await rollup({
        input: { entryA: 'virtual:a', entryB: 'virtual:b' },
        plugins: [createVirtualPlugin(modules), removeExportPlugin()],
      });
      const zeroConfigOut = await zeroConfigBundle.generate({
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: 'shared-[name].js',
      });

      const entryChunks = zeroConfigOut.output.filter(
        (item) => item.type === 'chunk' && item.isEntry,
      );
      const sharedChunks = zeroConfigOut.output.filter(
        (item) => item.type === 'chunk' && !item.isEntry,
      );
      expect(entryChunks).toHaveLength(2);
      for (const chunk of entryChunks) {
        if (chunk.type === 'chunk') {
          expect(chunk.code).not.toMatch(/export\s*\{/);
        }
      }
      expect(sharedChunks.length).toBeGreaterThanOrEqual(1);
      for (const chunk of sharedChunks) {
        if (chunk.type === 'chunk') {
          expect(chunk.code).toMatch(/export\s*\{/);
        }
      }

      const targetedBundle = await rollup({
        input: { entryA: 'virtual:a', entryB: 'virtual:b' },
        plugins: [
          createVirtualPlugin({
            'virtual:a': 'export function runA() { return 1; }',
            'virtual:b': 'export function runB() { return 2; }',
          }),
          removeExportPlugin({ target: 'entryA.js' }),
        ],
      });
      const targetedOut = await targetedBundle.generate({
        format: 'es',
        entryFileNames: '[name].js',
      });
      const chunkA = targetedOut.output.find((i) => i.fileName === 'entryA.js');
      const chunkB = targetedOut.output.find((i) => i.fileName === 'entryB.js');
      expect(chunkA?.type === 'chunk' && chunkA.code).not.toMatch(
        /export\s*\{/,
      );
      expect(chunkB?.type === 'chunk' && chunkB.code).toMatch(/export\s*\{/);
    });

    it('Rollup で文字列内 export・引用符付き export・ライセンスコメント footer・非ESM出力を正しく扱う', async () => {
      const edgeBundle = await rollup({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({
            'virtual:entry': [
              '/*! @license MIT */',
              'const msg = "こんにちは🚀export {";',
              'export { msg, msg as "a}b" };',
            ].join('\n'),
          }),
          removeExportPlugin(),
        ],
      });
      const edgeOut = await edgeBundle.generate({
        format: 'es',
        entryFileNames: 'out.js',
        footer: '/*! @license Footer */',
      });
      const code = edgeOut.output[0].code;
      expect(code).toContain('こんにちは🚀export {');
      expect(code).toContain('@license MIT');
      expect(code).toContain('@license Footer');
      expect(code).not.toMatch(/export\s*\{[^}]*msg/);
      expect(() => new Function(code)).not.toThrow();

      const cjsBundle = await rollup({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({ 'virtual:entry': 'export const a = 1;' }),
          removeExportPlugin(),
        ],
      });
      const cjsOut = await cjsBundle.generate({
        format: 'cjs',
        entryFileNames: 'out.js',
      });
      expect(cjsOut.output[0].code).toContain('exports.a = a;');
    });

    it('Rollup で onMissing（warn / error / ignore）が PluginContext と連携して動作する', async () => {
      const warnings: string[] = [];
      const warnBundle = await rollup({
        input: 'virtual:entry',
        onwarn(warning) {
          warnings.push(warning.message);
        },
        plugins: [
          createVirtualPlugin({ 'virtual:entry': 'export const x = 1;' }),
          removeExportPlugin({ target: 'nope.js' }),
        ],
      });
      await warnBundle.generate({ format: 'es', entryFileNames: 'out.js' });
      expect(warnings.some((m) => m.includes('chunk not found: nope.js'))).toBe(
        true,
      );

      const errBundle = await rollup({
        input: 'virtual:entry',
        plugins: [
          createVirtualPlugin({ 'virtual:entry': 'export const x = 1;' }),
          removeExportPlugin({ target: 'nope.js', onMissing: 'error' }),
        ],
      });
      await expect(
        errBundle.generate({ format: 'es', entryFileNames: 'out.js' }),
      ).rejects.toThrow(/chunk not found: nope\.js/);

      const ignoredWarnings: string[] = [];
      const ignoreBundle = await rollup({
        input: 'virtual:entry',
        onwarn(warning) {
          ignoredWarnings.push(warning.message);
        },
        plugins: [
          createVirtualPlugin({ 'virtual:entry': 'export const x = 1;' }),
          removeExportPlugin({ target: 'nope.js', onMissing: 'ignore' }),
        ],
      });
      await ignoreBundle.generate({ format: 'es', entryFileNames: 'out.js' });
      expect(ignoredWarnings).toHaveLength(0);
    });
  });

  it('rolldown / rollup の型定義を解決できない隔離環境で skipLibCheck: false の型チェックが通る', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'rpre-typecheck-'));
    try {
      const tscBin = resolve(process.cwd(), 'node_modules/.bin/tsc');

      // 1. src/index.ts 自体を一時ディレクトリへコピーして隔離検証（リポジトリの node_modules を辿れない状態）
      copyFileSync(
        resolve(process.cwd(), 'src/index.ts'),
        join(tempDir, 'isolated-src.ts'),
      );
      writeFileSync(
        join(tempDir, 'consumer-src.ts'),
        [
          'import { removeExportPlugin, type RemoveExportPlugin, type RemoveExportPluginOptions } from "./isolated-src.ts";',
          'const opts: RemoveExportPluginOptions = { target: "app.js", onMissing: "warn" };',
          'const p1: RemoveExportPlugin = removeExportPlugin();',
          'const p2: RemoveExportPlugin = removeExportPlugin(opts);',
          'void p1; void p2;',
        ].join('\n'),
      );
      writeFileSync(
        join(tempDir, 'tsconfig.src.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            allowImportingTsExtensions: true,
            strict: true,
            skipLibCheck: false,
            noEmit: true,
            types: [],
            lib: ['ES2022'],
          },
          files: ['consumer-src.ts'],
        }),
      );
      execFileSync(tscBin, ['-p', join(tempDir, 'tsconfig.src.json')], {
        stdio: 'pipe',
      });

      // 2. ビルド済み公開宣言（dist/index.d.mts / dist/index.d.cts）を隔離パッケージとして配置して検証
      const dtsEsm = resolve(process.cwd(), 'dist/index.d.mts');
      const dtsCjs = resolve(process.cwd(), 'dist/index.d.cts');
      if (existsSync(dtsEsm) && existsSync(dtsCjs)) {
        const pkgDir = join(
          tempDir,
          'node_modules',
          'rolldown-plugin-remove-export',
        );
        mkdirSync(join(pkgDir, 'dist'), { recursive: true });
        copyFileSync(
          resolve(process.cwd(), 'package.json'),
          join(pkgDir, 'package.json'),
        );
        copyFileSync(dtsEsm, join(pkgDir, 'dist', 'index.d.mts'));
        copyFileSync(dtsCjs, join(pkgDir, 'dist', 'index.d.cts'));

        writeFileSync(
          join(tempDir, 'consumer-esm.mts'),
          [
            'import { removeExportPlugin, type OnMissingBehavior, type RemoveExportPlugin, type RemoveExportPluginOptions } from "rolldown-plugin-remove-export";',
            'const mode: OnMissingBehavior = "error";',
            'const opts: RemoveExportPluginOptions = { target: "app.js", onMissing: mode };',
            'const p: RemoveExportPlugin = removeExportPlugin(opts);',
            'void p;',
          ].join('\n'),
        );
        writeFileSync(
          join(tempDir, 'consumer-cjs.cts'),
          [
            'import { removeExportPlugin, type RemoveExportPlugin } from "rolldown-plugin-remove-export";',
            'const p: RemoveExportPlugin = removeExportPlugin();',
            'void p;',
          ].join('\n'),
        );
        writeFileSync(
          join(tempDir, 'tsconfig.dist.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2022',
              module: 'Node16',
              moduleResolution: 'Node16',
              strict: true,
              skipLibCheck: false,
              noEmit: true,
              types: [],
              lib: ['ES2022'],
            },
            files: ['consumer-esm.mts', 'consumer-cjs.cts'],
          }),
        );
        execFileSync(tscBin, ['-p', join(tempDir, 'tsconfig.dist.json')], {
          stdio: 'pipe',
        });
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
