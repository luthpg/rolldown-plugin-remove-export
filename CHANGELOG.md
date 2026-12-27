# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-27

### Breaking Changes

- Changed `removeExportPlugin` signature from `removeExportPlugin(outputFileName: string)` to zero-config `removeExportPlugin(options?: RemoveExportPluginOptions)`.
  - When `options.target` is omitted, all entry chunks (`type === 'chunk' && isEntry`) in `outputBundle` are processed automatically while preserving shared chunks and assets.
  - To target a specific output chunk, pass `removeExportPlugin({ target: 'out.js' })`.
- Replaced `console.error(...)` on missing chunks with bundler-standard `this.warn()` / `this.error()` controlled by `options.onMissing` (`'warn' | 'error' | 'ignore'`, default `'warn'`).
- Dropped Node.js 20 support (EOL); minimum supported Node.js version is now `>= 22.12.0`.

### Added

- Exported `RemoveExportPluginOptions` and `OnMissingBehavior` types (external-type-free, `skipLibCheck: false` compatible).
- Support for removing multiple consecutive trailing local `export { ... };` statements.
- Fallback to the right-to-left scanner when `this.parse()` throws, and improved handling of indented export lines and adjacent license comments.
- Declared optional `rollup` (`^4.0.0 || ^5.0.0`) peer dependency alongside `rolldown` (`^1.0.0`) and added Rollup integration tests and SourceMap v3 VLQ integrity tests.

## [0.1.5] - 2026-12-23

- Migrated library bundler to `tsdown` with dual ESM/CJS outputs, `.d.mts`/`.d.cts` declarations, and `publint` verification.
- Unified CI/CD and npm Trusted Publishing (OIDC Provenance) workflows.

## [0.1.4] - 2026-12-10

- Replaced regex-only removal with `this.parse` AST analysis and a right-to-left fallback scanner.
- Added Rolldown `^1.0.0` support, non-ESM format guard, and `//# sourceMappingURL=` preservation.

## [0.1.0] - 2025-07-08

- Initial release.
