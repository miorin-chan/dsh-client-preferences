# @miorin/dsh-client-preferences

Browser `localStorage` preference stores, cross-tab `StorageEvent` synchronization,
and the Atlas `SavedPreference<T>` accessor bridge for DeepSeek Harness client plugins.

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
- `@miorin/dsh-client-preferences`: re-exports both modules.

## Usage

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
npm run check
npm pack --dry-run
```
