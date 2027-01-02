# @miorin/dsh-client-preferences

Profile preferences, browser `localStorage` stores, cross-tab synchronization,
and Atlas device preference accessors for DeepSeek Harness client plugins.

See [DESIGN.md](DESIGN.md) for boundaries and invariants, or [README.zh.md](README.zh.md) for Chinese docs.

## Install

Add as a `devDependency` so plugin bundlers inline the helpers with zero runtime dependencies:

```sh
pnpm add -D @miorin/dsh-client-preferences
```

## Exports

- `@miorin/dsh-client-preferences/storage`
  - Helpers: `resolveLocalStorage`, `notifyPreferenceListeners`, `watchStorageKeys`
  - Codecs: `booleanPreferenceCodec`, `enumPreferenceCodec`, `stringPreferenceCodec`, `jsonPreferenceCodec`
  - Stores: `createPreferenceField`, `createJsonPreferencesStore`, `createKeyedPreferencesStore`
- `@miorin/dsh-client-preferences/atlas`
  - Constants & helpers: `ATLAS_PREFERENCE_CONTRACT_VERSION` (`1`), `sameSavedPreference` (`sameSaved`),
    `displayedSavedPreference`, `readStoredSavedPreference`, `atlasServiceName`, `createAtlasPreferenceService`,
    `provideAtlasPreferences`
  - Combined store + accessor: `createAtlasStoredPreference`
- The main entry re-exports `storage` and `atlas`.

## Profile preferences

Declare volatile fields on the Host and inject `@deepseek-ai/dsh-client-ui-settings` on the client.
Import the dedicated `profile` subpath and use one form per plugin entry.

```ts
import { createProfilePreferences } from '@miorin/dsh-client-preferences/profile'

const form = ctx.configForms.get<{ visible: boolean }>('dsh-example')
const display = createProfilePreferences(form, {
  visible: {
    defaultValue: true,
    validate: (value): value is boolean => typeof value === 'boolean',
  },
})
ctx.effect(() => () => display.dispose())
```

Subscribe with `getSnapshot` and `subscribe`.
Wait for `isReady()` before initializing a temporary view.
Check `isWritable()` before `set` or `update` and report a `false` result on the affected control.
For upgrades, return `undefined` from `readLegacy` for missing or corrupt values.
In `clearLegacy`, remove only the matching field after checking its value again.

## Device preferences

```ts
import {
  createAtlasStoredPreference,
  createJsonPreferencesStore,
  provideAtlasPreferences,
} from '@miorin/dsh-client-preferences'

const scope = createAtlasStoredPreference({
  key: 'dsh.example.scope.v1',
  defaultValue: 'narrow',
  validate: (v): v is 'narrow' | 'always' => v === 'narrow' || v === 'always',
})

provideAtlasPreferences(ctx, '@miorin/dsh-example', 'display', { scope: scope.accessor })

const prefs = createJsonPreferencesStore({
  key: 'dsh.example.preferences.v1',
  normalize: raw => normalizeMyPrefs(raw),
})
```

## Verify

```sh
pnpm run check
pnpm pack --dry-run
```
