import { type OutputChunk, type Plugin, rolldown } from 'rolldown';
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
    const plugin: Plugin = removeExportPlugin('out.js') as Plugin;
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

  it('コード中の文字列リテラル内の export 記述は削除しない', () => {
    const chunk: OutputChunk = {
      code: 'const msg = "export { fake };";\nexport { msg };\n',
      fileName: 'out.js',
    } as any;
    const outputBundle = { 'out.js': chunk };

    const plugin: Plugin = removeExportPlugin('out.js') as Plugin;
    typeof plugin?.generateBundle === 'function' &&
      // @ts-expect-error
      plugin.generateBundle({}, outputBundle);

    expect(chunk.code).toContain('const msg = "export { fake };";');
    expect(chunk.code).not.toContain('export { msg };');
  });

  it('対象のチャンクが見つからない場合はエラーログを出して処理を中断する', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const outputBundle = {};

    const plugin: Plugin = removeExportPlugin('missing.js') as Plugin;
    typeof plugin?.generateBundle === 'function' &&
      // @ts-expect-error
      plugin.generateBundle({}, outputBundle);

    expect(errorSpy).toHaveBeenCalledWith('chunk not found: missing.js');
    errorSpy.mockRestore();
  });
});
