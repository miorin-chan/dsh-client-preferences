# dsh-client-preferences 设计

本文记录 `@miorin/dsh-client-preferences` 的定位、共享契约边界与成功标准。
接入方式与导出列表见 [README.zh.md](README.zh.md)。

## 要解决的问题

工作区中有十余个客户端插件各自维护 `localStorage` 读写、跨标签页 `StorageEvent` 同步、
存储受限时的异常隔离与内存态降级；其中接入 Atlas 设备偏好的插件（`dsh-atlas-profile`、`dsh-compact-topbar`、
`dsh-session-list-toggle`、`dsh-watched-sessions`）还重复实现了
`SavedPreference<T>`（`explicit` | `inherited` | `unavailable`）三态比较、
写后回读校验、UI 与 Atlas 双订阅集合隔离及卸载后的失活围栏。

## 定位与边界

- **本地偏好存储（`./storage`）**：提供零依赖的 `resolveLocalStorage`（容忍受限环境访问 `localStorage` 抛错）、
  `notifyPreferenceListeners`（异常隔离广播）、`watchStorageKeys`（兼容 `event.key === null` 全量清库通知）、
  四类常用编解码器（`booleanPreferenceCodec`、`enumPreferenceCodec`、`stringPreferenceCodec`、
  支持 `null` 触发 `removeItem` 的 `jsonPreferenceCodec`），以及三种不改变既有键格式的存储构造器：
  - `createPreferenceField`（单值键，如 `'true'` / `'narrow'`）；
  - `createJsonPreferencesStore`（单 JSON 对象键，如 `dsh.iceberg.preferences.v1`）；
  - `createKeyedPreferencesStore`（多键分字段，如 `dsh.activity-hub.*.v1`、`dsh.whale-post.*.v1`）。
- **Atlas 设备偏好桥接（`./atlas`）**：集中维护 `ATLAS_PREFERENCE_CONTRACT_VERSION`（`1`）、
  `SavedPreference<T>` / `ResolvedSavedPreference<T>` / `AtlasPreferenceAccessor<T>`、
  `sameSavedPreference`、`displayedSavedPreference`、`readStoredSavedPreference`、
  `createAtlasStoredPreference`（写后立即回读校验、分离 UI 与 Atlas 订阅集、
  卸载后拒绝读写与订阅）及 `atlasServiceName` / `createAtlasPreferenceService` / `provideAtlasPreferences`。
- **不包含**：不包含草稿/笔记库/缓存等非偏好存储，不包含 React 控件，
  不改变消费插件已有的 `localStorage` 键名与编码格式；运行期零依赖，不依赖 `@deepseek-ai/*` 或 `node:*`。

## 成功标准

| 场景 | 可观察结果 |
| --- | --- |
| 存储格式向后兼容 | 单值原始字符串、`'1'/'0'` 布尔串、多键分字段与单 JSON 对象均原样读写，可无损迁移既有插件键。 |
| 异常与受限环境隔离 | `localStorage` getter 抛错、配额不足或损坏 JSON 不抛异常；按策略保留旧值或仅内存生效；单个监听者抛错不中断广播。 |
| 跨标签页同步 | `storage` 事件按关注键或 `key === null` 触发重读与通知；`dispose()` 后移除监听且停止推送。 |
| Atlas 三态与回读校验 | 准确区分 `explicit`、`inherited` 与 `unavailable`（`storage` / `invalid` / `inactive`）；写入后回读不一致时抛错；卸载后 `read()` 返回 `inactive` 且 `write()`/`subscribe()` 抛错。 |
| 零运行时泄漏 | `dist/*.js` 与 `.d.ts` 不含 `@deepseek-ai/*`、`node:*` 或外部运行时依赖导入。 |
