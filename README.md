# rolldown-plugin-remove-export

[![npm version](https://img.shields.io/npm/v/rolldown-plugin-remove-export.svg)](https://www.npmjs.com/package/rolldown-plugin-remove-export)
[![license](https://img.shields.io/npm/l/rolldown-plugin-remove-export.svg)](./LICENSE)

A lightweight [Rolldown](https://rolldown.rs/) (and Rollup-compatible) plugin that removes the trailing `export { ... };` statement from a bundled output file.

## Why?

When bundling code for environments that do not support ES module `export` syntax—such as **Google Apps Script (clasp)** or plain global scripts—you often still need to `export` top-level functions in your source files so tree-shaking does not strip them away.

`rolldown-plugin-remove-export` removes the trailing `export { ... };` statement during `generateBundle`, keeping your bundled functions intact without leaving invalid `export` syntax in the output.

## Installation

```bash
npm install -D rolldown-plugin-remove-export
```

```bash
pnpm add -D rolldown-plugin-remove-export
```

```bash
yarn add -D rolldown-plugin-remove-export
```

## Usage

Given an entry file `src/index.ts`:

```ts
export function myFunction() {
  console.log('Hello, world!');
}
```

Add `removeExportPlugin` to your `rolldown.config.ts`:

```ts
import { defineConfig } from 'rolldown';
import { removeExportPlugin } from 'rolldown-plugin-remove-export';

export default defineConfig({
  input: 'src/index.ts',
  output: {
    file: 'dist/out.js',
  },
  plugins: [removeExportPlugin('out.js')],
});
```

### Output

**Before (without plugin):**

```js
// src/index.ts
function myFunction() {
  console.log("Hello, world!");
}
export { myFunction };
```

**After (with plugin):**

```js
// src/index.ts
function myFunction() {
  console.log("Hello, world!");
}
```

## API

### `removeExportPlugin(outputFileName)`

Creates a Rolldown plugin that strips the trailing `export { ... };` statement from the specified output chunk.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `outputFileName` | `string` | Yes | The output chunk file name in the bundle (e.g. `'out.js'` when `output.file` is `'dist/out.js'`). |

**Returns:** `RemoveExportPlugin` (compatible with Rolldown and Rollup `Plugin`)

#### Notes

- Pass the chunk's file name relative to the output directory (e.g. `'out.js'`), not the full path (`'dist/out.js'`).
- Works with standard ESM output, minified bundles (`minify: true`), and sourcemaps (`sourcemap: true`, preserving `//# sourceMappingURL=...`).
- If the specified chunk is not found in `outputBundle`, an error is logged via `console.error` and the bundle is left unchanged.

## Development

```bash
# Install dependencies
pnpm install

# Lint and format with Biome
pnpm run check

# Type check with TypeScript
pnpm run typecheck

# Run tests with Vitest
pnpm run test

# Build the library
pnpm run build

# Run all CI checks (lint, typecheck, test, build)
pnpm run ci
```

## License

[MIT](./LICENSE)