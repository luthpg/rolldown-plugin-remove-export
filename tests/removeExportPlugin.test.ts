import {
  type OutputChunk,
  type Plugin,
  type RolldownPlugin,
  rolldown,
} from 'rolldown';
import { describe, expect, it, vi } from 'vitest';
import { removeExportPlugin } from '../src/index.js';

describe('removeExportPlugin', () => {
  it('transpiledコメントとエクスポート削除が行われる', () => {
    // モックのoutputBundle
    const codeBefore = `const a = 1;\n//#endregion\nexport { a };`;
    const chunk: OutputChunk = {
      code: codeBefore,
      fileName: 'out.js',
      // OutputChunkの他の必須プロパティは適宜追加
    } as any;
    const outputBundle = { 'out.js': chunk };

    // プラグインのgenerateBundle呼び出し
    const plugin: Plugin = removeExportPlugin('out.js');
    const rolldownPlugin: RolldownPlugin = removeExportPlugin('out.js');
    expect(rolldownPlugin.name).toBe('remove-export');
    typeof plugin?.generateBundle === 'function' &&
      // @ts-expect-error
      plugin.generateBundle({}, outputBundle);

    // 結果検証
    expect(chunk.code).not.toContain('export { a }');
    expect(chunk.code).toContain('const a = 1;');
  });

  it('Rolldown 1.x のバンドル出力から末尾の export を削除する', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        {
          name: 'virtual-entry',
          resolveId(id) {
            if (id === 'virtual:entry') return id;
          },
          load(id) {
            if (id === 'virtual:entry') {
              return 'export function myFunction() { console.log("Hello, world!"); }';
            }
          },
        },
        removeExportPlugin('out.js'),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: 'out.js',
    });

    expect(output[0].code).toContain('function myFunction()');
    expect(output[0].code).not.toContain('export {');
  });

  it('minify: true のバンドル出力から末尾の export を削除する', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        {
          name: 'virtual-entry',
          resolveId(id) {
            if (id === 'virtual:entry') return id;
          },
          load(id) {
            if (id === 'virtual:entry') {
              return 'export function foo() { return 1; } export const bar = 2;';
            }
          },
        },
        removeExportPlugin('out.js'),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: 'out.js',
      minify: true,
    });

    expect(output[0].code).toContain('return 1');
    expect(output[0].code).not.toMatch(/export\s*\{/);
  });

  it('sourcemap: true の場合は sourceMappingURL コメントを保持して export を削除する', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        {
          name: 'virtual-entry',
          resolveId(id) {
            if (id === 'virtual:entry') return id;
          },
          load(id) {
            if (id === 'virtual:entry') {
              return 'export function foo() { return 1; }';
            }
          },
        },
        removeExportPlugin('out.js'),
      ],
    });
    const { output } = await bundle.generate({
      entryFileNames: 'out.js',
      sourcemap: true,
    });

    expect(output[0].code).toContain('function foo()');
    expect(output[0].code).not.toContain('export {');
    expect(output[0].code).toContain('//# sourceMappingURL=out.js.map');
  });

  it('文字列中の "export {" を破損せず末尾の export 宣言のみ削除する（通常・minify・Rolldown実バンドル）', async () => {
    for (const minify of [false, true]) {
      const bundle = await rolldown({
        input: 'virtual:entry',
        plugins: [
          {
            name: 'virtual-entry',
            resolveId(id) {
              if (id === 'virtual:entry') return id;
            },
            load(id) {
              if (id === 'virtual:entry') {
                return 'export const msg = "こんにちは🚀export {";';
              }
            },
          },
          removeExportPlugin('out.js'),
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
          {
            name: 'virtual-entry',
            resolveId(id) {
              if (id === 'virtual:entry') return id;
            },
            load(id) {
              if (id === 'virtual:entry') {
                return 'const foo = 1; export { foo as "a}b" };';
              }
            },
          },
          removeExportPlugin('out.js'),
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
      const plugin = removeExportPlugin('out.js');
      plugin.generateBundle({}, { 'out.js': chunk });
      expect(chunk.code).toBe(expected);
    }
  });

  it('非ESM出力（例: CJS + トップレベル return）は解析せずそのまま通過させる', async () => {
    const bundle = await rolldown({
      input: 'virtual:entry',
      plugins: [
        {
          name: 'virtual-entry',
          resolveId(id) {
            if (id === 'virtual:entry') return id;
          },
          load(id) {
            if (id === 'virtual:entry') {
              return 'export const a = 1;';
            }
          },
        },
        removeExportPlugin('out.js'),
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

  it('対象のチャンクが見つからない場合はエラーログを出して処理を中断する', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const outputBundle = {};

    const plugin = removeExportPlugin('missing.js');
    plugin.generateBundle({}, outputBundle);

    expect(errorSpy).toHaveBeenCalledWith('chunk not found: missing.js');
    errorSpy.mockRestore();
  });
});
