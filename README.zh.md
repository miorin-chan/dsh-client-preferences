# @miorin/dsh-client-preferences

为 DeepSeek Harness 插件提供配置档偏好、浏览器 `localStorage` 存储、跨标签页同步和 Atlas 设备偏好访问器。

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
- `@miorin/dsh-client-preferences` 的主入口重新导出 `storage` 与 `atlas`。

## 配置档偏好

在 Host 声明可热更新字段，在客户端注入 `@deepseek-ai/dsh-client-ui-settings`。
从独立的 `profile` 子路径导入适配器，每个插件行使用一个表单。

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

界面通过 `getSnapshot` 和 `subscribe` 订阅，等 `isReady()` 后再初始化当前视图。
可写时调用 `set` 或 `update`，返回 `false` 时在对应控件提示失败。
迁移旧键时，`readLegacy` 对缺失或损坏值返回 `undefined`，`clearLegacy` 只清理仍匹配的旧字段。

## 设备偏好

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
pnpm run check
pnpm pack --dry-run
```
