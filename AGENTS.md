# Agent Guidelines

Package-specific rules for `@miorin/dsh-client-preferences`, supplementing the enclosing workspace `AGENTS.md`,
`AGENTS.local.md`, and `packages/AGENTS.md`.

## Scope

- `@miorin/dsh-client-preferences` is a zero-runtime-dependency `L0-shared` library providing safe
  browser `localStorage` preference stores, cross-tab `StorageEvent` synchronization,
  and the Atlas `SavedPreference<T>` readback-verified accessor bridge.
  Keep it within the scope and invariants recorded in [DESIGN.md](DESIGN.md).
- Do not couple this package to plugin-specific storage keys, React components,
  or non-preference document stores such as drafts or notes databases.

## Project documentation

- `README.md` is for consumers and prefers English; `README.zh.md` is its Chinese version.
- [DESIGN.md](DESIGN.md) is the product design entry point in Chinese.
- `CHANGELOG.md` records changes for each release.

## Implementation

- Keep `dependencies` and `peerDependencies` absent, and keep `types: []` in `tsconfig.build.json`
  so `src/` uses only standard ES2023 and browser DOM APIs.
- Published artifacts under `dist/` must not import or leak `@deepseek-ai/*` or `node:*`.
- Run `pnpm run check` (`build`, `typecheck`, `test:unit`, and `build.mts --check`) and `pnpm pack --dry-run`.
