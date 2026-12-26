# @miorin/dsh-client-preferences

面向 DeepSeek Harness 客户端插件的浏览器 `localStorage` 偏好存储、
跨标签页 `StorageEvent` 同步与 Atlas `SavedPreference<T>` 访问器桥接包（`L0-shared`）。

设计边界与成功标准见 [DESIGN.md](DESIGN.md)，英文文档见 [README.md](README.md)。

## 安装

作为 `devDependencies` 安装，由插件构建工具内联进 `client.js`，保持零运行时依赖：

```sh
pnpm add -D @miorin/dsh-client-preferences
```

## 导出

- `@miorin/dsh-client-preferences/storage`
  - 工具函数：`resolveLocalStorage`、`notifyPreferenceListeners`、`watchStorageKeys`
  - 编解码器：`booleanPreferenceCodec`、`enumPreferenceCodec`、`stringPreferenceCodec`、`jsonPreferenceCodec`
  - 存储构造器：`createPreferenceField`、`createJsonPreferencesStore`、`createKeyedPreferencesStore`
- `@miorin/dsh-client-preferences/atlas`
  - 常量与辅助：`ATLAS_PREFERENCE_CONTRACT_VERSION`（`1`）、`sameSavedPreference`（`sameSaved`）、
    `displayedSavedPreference`、`readStoredSavedPreference`、`atlasServiceName`、`createAtlasPreferenceService`、
    `provideAtlasPreferences`
  - 存储与访问器组合：`createAtlasStoredPreference`
- `@miorin/dsh-client-preferences`：重新导出上述全部符号。

## 用法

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

## 验证

```sh
npm run check
npm pack --dry-run
```
