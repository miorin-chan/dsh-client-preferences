/**
 * Browser `localStorage` preference codecs, safe storage resolution, cross-tab
 * `StorageEvent` synchronization, and reactive stores compatible with
 * `useSyncExternalStore`.
 */

/** Minimal Storage subset needed for reading, writing, and optionally removing keys. */
export interface PreferenceStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

/** Minimal Window-like target delivering browser `storage` events. */
export interface StorageEventTargetLike {
  addEventListener(type: 'storage', listener: (event: StorageEvent) => void): void
  removeEventListener(type: 'storage', listener: (event: StorageEvent) => void): void
}

/** Observable value contract directly compatible with `useSyncExternalStore`. */
export interface ReadablePreference<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** Whether failed writes retain the previous snapshot or apply in-memory for this tab. */
export type WriteFailurePolicy = 'keep' | 'temporary'

/** Codec translating between raw `localStorage` strings and typed preference values. */
export interface PreferenceCodec<T> {
  parse(raw: string | null): T
  /** Returning `null` removes the key via `removeItem` when available. */
  format(value: T): string | null
  validate?(value: T): boolean
  equals?(left: T, right: T): boolean
}

/** Lazily resolved or static storage source accepted by store constructors. */
export type StorageOption =
  | PreferenceStorageLike
  | null
  | undefined
  | (() => PreferenceStorageLike | undefined)

/** Options for {@link createPreferenceField}. */
export interface PreferenceFieldOptions<T> {
  readonly key: string
  readonly codec: PreferenceCodec<T>
  readonly storage?: StorageOption
  readonly onWriteFailure?: WriteFailurePolicy
  readonly target?: StorageEventTargetLike | null
  readonly listenStorage?: boolean
}

/** Single-key reactive preference store. */
export interface PreferenceFieldStore<T> extends ReadablePreference<T> {
  readonly key: string
  set(next: T): boolean
  sync(): void
  dispose(): void
}

/** Options for {@link createJsonPreferencesStore}. */
export interface JsonPreferencesStoreOptions<T extends object> {
  readonly key: string
  readonly normalize: (raw: unknown) => T
  readonly equals?: (left: T, right: T) => boolean
  readonly storage?: StorageOption
  readonly onWriteFailure?: WriteFailurePolicy
  readonly target?: StorageEventTargetLike | null
  readonly listenStorage?: boolean
}

/** Reactive store persisting one structured object under a single JSON `localStorage` key. */
export interface JsonPreferencesStore<T extends object> extends ReadablePreference<T> {
  readonly key: string
  set(next: T): boolean
  update(patch: Partial<T>): boolean
  sync(): void
  dispose(): void
}

/** Options for {@link createKeyedPreferencesStore}. */
export interface KeyedPreferencesStoreOptions<T extends Record<string, unknown>> {
  readonly keys: { readonly [K in keyof T]: string }
  readonly codecs: { readonly [K in keyof T]: PreferenceCodec<T[K]> }
  readonly storage?: StorageOption
  readonly onWriteFailure?: WriteFailurePolicy
  readonly target?: StorageEventTargetLike | null
  readonly listenStorage?: boolean
}

/** Reactive store persisting each field under its own dedicated `localStorage` key. */
export interface KeyedPreferencesStore<T extends Record<string, unknown>> extends ReadablePreference<T> {
  set<K extends keyof T>(field: K, value: T[K]): boolean
  sync(key?: string | null): void
  dispose(): void
}

function defaultEventTarget(target?: StorageEventTargetLike | null): StorageEventTargetLike | undefined {
  if (target !== undefined) return target ?? undefined
  const win = (globalThis as { window?: Partial<StorageEventTargetLike> }).window
  if (win && typeof win.addEventListener === 'function' && typeof win.removeEventListener === 'function') {
    return win as StorageEventTargetLike
  }
  return undefined
}

/**
 * Resolve `localStorage` safely without throwing in restricted frames, SSR, or
 * sandboxed iframes. Pass `null` to explicitly disable persistence.
 */
export function resolveLocalStorage(explicit?: StorageOption): PreferenceStorageLike | undefined {
  if (typeof explicit === 'function') {
    try {
      return explicit()
    } catch {
      return undefined
    }
  }
  if (explicit === null) return undefined
  if (explicit !== undefined) return explicit
  try {
    const win = (globalThis as { window?: { localStorage?: PreferenceStorageLike }; localStorage?: PreferenceStorageLike })
    const storage = win.window?.localStorage ?? win.localStorage
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return storage
    }
  } catch {
    // Accessing localStorage can throw SecurityError in restricted environments.
  }
  return undefined
}

/**
 * Invoke a snapshot of listeners, skipping listeners removed mid-broadcast and
 * isolating thrown errors so one broken subscriber cannot abort updates.
 */
export function notifyPreferenceListeners(listeners: ReadonlySet<() => void>): void {
  for (const listener of [...listeners]) {
    if (!listeners.has(listener)) continue
    try {
      listener()
    } catch {
      // A detached or failing consumer must not block other subscribers.
    }
  }
}

/**
 * Subscribe to browser `storage` events for one or more keys (also firing when
 * `event.key === null`, indicating `storage.clear()`).
 */
export function watchStorageKeys(
  keys: readonly string[] | ReadonlySet<string>,
  onChange: (key: string | null) => void,
  target?: StorageEventTargetLike | null,
): () => void {
  const eventTarget = defaultEventTarget(target)
  if (!eventTarget) return () => {}
  const watched = keys instanceof Set ? keys : new Set(keys)
  const onStorage = (event: StorageEvent): void => {
    const key = event.key
    if (key !== null && !watched.has(key)) return
    onChange(key)
  }
  eventTarget.addEventListener('storage', onStorage)
  return () => {
    eventTarget.removeEventListener('storage', onStorage)
  }
}

/** Codec accepting `'true'`/`'1'` and `'false'`/`'0'`, writing either boolean or binary text. */
export function booleanPreferenceCodec(
  defaultValue: boolean,
  formatStyle: 'boolean' | 'binary' = 'boolean',
): PreferenceCodec<boolean> {
  return {
    parse(raw) {
      if (raw === 'true' || raw === '1') return true
      if (raw === 'false' || raw === '0') return false
      return defaultValue
    },
    format(value) {
      if (formatStyle === 'binary') return value ? '1' : '0'
      return value ? 'true' : 'false'
    },
    validate: (value): value is boolean => typeof value === 'boolean',
    equals: Object.is,
  }
}

/** Codec validating against a closed list of string literals. */
export function enumPreferenceCodec<T extends string>(
  values: readonly T[],
  defaultValue: T,
): PreferenceCodec<T> {
  const allowed = new Set<string>(values)
  return {
    parse(raw) {
      return raw !== null && allowed.has(raw) ? raw as T : defaultValue
    },
    format(value) {
      return value
    },
    validate: (value): value is T => typeof value === 'string' && allowed.has(value),
    equals: Object.is,
  }
}

/** Codec storing plain strings with optional validation and fallback. */
export function stringPreferenceCodec(
  defaultValue: string,
  validate?: (value: string) => boolean,
): PreferenceCodec<string> {
  return {
    parse(raw) {
      if (raw === null) return defaultValue
      if (validate && !validate(raw)) return defaultValue
      return raw
    },
    format(value) {
      return value
    },
    ...(validate === undefined ? {} : { validate }),
    equals: Object.is,
  }
}

/** Codec storing JSON values; optionally removes the key when writing `null`. */
export function jsonPreferenceCodec<T>(
  normalize: (raw: unknown) => T,
  options: {
    readonly equals?: (left: T, right: T) => boolean
    readonly removeWhenNull?: boolean
  } = {},
): PreferenceCodec<T> {
  const equals = options.equals ?? ((left: T, right: T) => Object.is(left, right) || JSON.stringify(left) === JSON.stringify(right))
  return {
    parse(raw) {
      if (raw === null) return normalize(undefined)
      try {
        return normalize(JSON.parse(raw))
      } catch {
        return normalize(undefined)
      }
    },
    format(value) {
      if (options.removeWhenNull && value === null) return null
      return JSON.stringify(value)
    },
    equals,
  }
}

function writeRaw(
  storage: PreferenceStorageLike | undefined,
  key: string,
  encoded: string | null,
): boolean {
  if (!storage) return false
  try {
    if (encoded === null) {
      if (typeof storage.removeItem !== 'function') return false
      storage.removeItem(key)
    } else {
      storage.setItem(key, encoded)
    }
    return true
  } catch {
    return false
  }
}

function readRaw(
  storage: PreferenceStorageLike | undefined,
  key: string,
): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

/** Create a reactive store bound to a single `localStorage` key. */
export function createPreferenceField<T>(
  options: PreferenceFieldOptions<T>,
): PreferenceFieldStore<T> {
  const { key, codec, onWriteFailure = 'keep', listenStorage = true } = options
  const equals = codec.equals ?? Object.is
  const getStorage = () => resolveLocalStorage(options.storage)
  const read = () => codec.parse(readRaw(getStorage(), key))

  let current = read()
  let disposed = false
  const listeners = new Set<() => void>()

  const publish = (next: T): void => {
    if (disposed || equals(current, next)) return
    current = next
    notifyPreferenceListeners(listeners)
  }

  const unwatch = listenStorage
    ? watchStorageKeys([key], () => publish(read()), options.target)
    : () => {}

  return {
    key,
    getSnapshot: () => current,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      if (disposed) return false
      if (codec.validate !== undefined && !codec.validate(next)) return false
      const encoded = codec.format(next)
      let published = next
      if (codec.validate !== undefined) {
        published = encoded === null ? next : codec.parse(encoded)
      } else if (encoded !== null) {
        const roundTripped = codec.parse(encoded)
        if (!equals(roundTripped, next)) return false
      }
      const persisted = writeRaw(getStorage(), key, encoded)
      if (persisted || onWriteFailure === 'temporary') publish(published)
      return persisted
    },
    sync() {
      publish(read())
    },
    dispose() {
      if (disposed) return
      disposed = true
      unwatch()
      listeners.clear()
    },
  }
}

/** Create a reactive store persisting a structured object under one JSON `localStorage` key. */
export function createJsonPreferencesStore<T extends object>(
  options: JsonPreferencesStoreOptions<T>,
): JsonPreferencesStore<T> {
  const codec = jsonPreferenceCodec(options.normalize, { equals: options.equals })
  const field = createPreferenceField<T>({
    key: options.key,
    codec,
    storage: options.storage,
    onWriteFailure: options.onWriteFailure,
    target: options.target,
    listenStorage: options.listenStorage,
  })
  return {
    key: options.key,
    getSnapshot: field.getSnapshot,
    subscribe: field.subscribe,
    set(next) {
      return field.set(options.normalize(next))
    },
    update(patch) {
      return field.set(options.normalize({ ...field.getSnapshot(), ...patch }))
    },
    sync: field.sync,
    dispose: field.dispose,
  }
}

/** Create a reactive store persisting each record field under its own `localStorage` key. */
export function createKeyedPreferencesStore<T extends Record<string, unknown>>(
  options: KeyedPreferencesStoreOptions<T>,
): KeyedPreferencesStore<T> {
  const { keys, codecs, onWriteFailure = 'keep', listenStorage = true } = options
  const fields = Object.keys(keys) as (keyof T)[]
  const keyToField = new Map<string, keyof T>()
  for (const field of fields) keyToField.set(keys[field], field)
  const getStorage = () => resolveLocalStorage(options.storage)

  const readField = <K extends keyof T>(storage: PreferenceStorageLike | undefined, field: K): T[K] =>
    codecs[field].parse(readRaw(storage, keys[field]))

  const readAll = (): T => {
    const storage = getStorage()
    const next = {} as T
    for (const field of fields) next[field] = readField(storage, field)
    return next
  }

  const sameField = <K extends keyof T>(field: K, left: T[K], right: T[K]): boolean => {
    const eq = codecs[field].equals ?? Object.is
    return eq(left, right)
  }

  let current = readAll()
  let disposed = false
  const listeners = new Set<() => void>()

  const publishSnapshot = (next: T): void => {
    if (disposed) return
    const changed = fields.some(field => !sameField(field, current[field], next[field]))
    if (!changed) return
    current = next
    notifyPreferenceListeners(listeners)
  }

  const sync = (changedKey: string | null = null): void => {
    if (disposed) return
    if (changedKey === null) {
      publishSnapshot(readAll())
      return
    }
    const field = keyToField.get(changedKey)
    if (field === undefined) return
    const nextValue = readField(getStorage(), field)
    if (sameField(field, current[field], nextValue)) return
    current = { ...current, [field]: nextValue }
    notifyPreferenceListeners(listeners)
  }

  const unwatch = listenStorage
    ? watchStorageKeys([...keyToField.keys()], key => sync(key), options.target)
    : () => {}

  return {
    getSnapshot: () => current,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(field, value) {
      if (disposed) return false
      const codec = codecs[field]
      if (codec.validate !== undefined && !codec.validate(value)) return false
      const encoded = codec.format(value)
      let published = value
      if (codec.validate !== undefined) {
        published = encoded === null ? value : codec.parse(encoded)
      } else if (encoded !== null && !sameField(field, codec.parse(encoded), value)) {
        return false
      }
      const persisted = writeRaw(getStorage(), keys[field], encoded)
      if ((persisted || onWriteFailure === 'temporary') && !sameField(field, current[field], published)) {
        current = { ...current, [field]: published }
        notifyPreferenceListeners(listeners)
      }
      return persisted
    },
    sync,
    dispose() {
      if (disposed) return
      disposed = true
      unwatch()
      listeners.clear()
    },
  }
}
