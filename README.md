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
  plugins: [removeExportPlugin()],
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

### `removeExportPlugin(options?)`

Creates a Rolldown/Rollup plugin that strips trailing `export { ... };` statements from ESM output chunks.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `target` | `string` | `undefined` | Specific output chunk file name relative to the output directory (e.g. `'out.js'`). When omitted, all entry chunks (`type === 'chunk' && isEntry`) in the bundle are processed automatically while preserving shared chunks and assets. |
| `onMissing` | `'warn' \| 'error' \| 'ignore'` | `'warn'` | Action to take when the specified `target` chunk (or any entry chunk when `target` is omitted) is not found in `outputBundle`. Uses the bundler's `this.warn()` / `this.error()` hook context. |

**Returns:** `RemoveExportPlugin` (structurally compatible with Rolldown and Rollup `Plugin`, with no external type dependencies — works with `skipLibCheck: false` even when `rolldown` / `rollup` types are not installed).

#### Targeting a specific chunk

When bundling multiple entries and only a specific output chunk should have its trailing `export` removed:

```ts
plugins: [removeExportPlugin({ target: 'out.js', onMissing: 'error' })]
```

#### Behavior Notes

- Works with standard ESM output, minified bundles (`minify: true`), external/inline sourcemaps (`sourcemap: true` / `'inline'`, preserving `//# sourceMappingURL=...` and SourceMap v3 mappings), quoted export names, consecutive trailing `export { ... };` statements, and adjacent license comments.
- Non-ESM output formats (such as `cjs`, `iife`, `umd`) are skipped without parsing.
- Re-exports (`export { x } from '...'`, `export * from '...'`) and `export default` declarations are left untouched.

## Migration from v0.1.x

- **Zero-config default:** Replace `removeExportPlugin('out.js')` with `removeExportPlugin()`. If you need to restrict removal to a single chunk name, pass `removeExportPlugin({ target: 'out.js' })`.
- **Bundler-native diagnostics:** Missing chunks now report through Rollup/Rolldown's `this.warn()` (configurable via `onMissing: 'warn' | 'error' | 'ignore'`) instead of calling `console.error()`.
- **Node.js requirement:** Minimum supported Node.js version is now `>= 22.12.0` (Node.js 20 is EOL).

## Requirements & Compatibility

- **Node.js:** `>= 22.12.0`
- **Rolldown:** `^1.0.0` (verified with `1.6.x`)
- **Rollup:** `^4.0.0 || ^5.0.0` (verified with `5.2.x`)

## SemVer & Scope Policy

This package follows [Semantic Versioning 2.0.0](https://semver.org/):

- **Stable v1 contract:** `removeExportPlugin(options?)`, the external-type-free `RemoveExportPlugin` / `RemoveExportPluginOptions` / `OnMissingBehavior` types, and trailing local `export { ... };` removal across ESM / `minify` / `sourcemap` / license-comment / string-literal edge cases.
- **Out of scope for v1:** Stripping inline `export` keywords from `export default` or `export function foo()` declarations.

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

# Build the library (including publint check)
pnpm run build

# Run all CI checks (lint, typecheck, test, build)
pnpm run ci
```

## License

[MIT](./LICENSE)