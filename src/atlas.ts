/**
 * Atlas `SavedPreference<T>` readback-verified accessor bridge and `atlas:<pkg>#<id>`
 * service registration helpers built on top of browser `localStorage`.
 */

import {
  notifyPreferenceListeners,
  resolveLocalStorage,
  watchStorageKeys,
  type PreferenceStorageLike,
  type ReadablePreference,
  type StorageEventTargetLike,
  type StorageOption,
  type WriteFailurePolicy,
} from './storage.js'

/** Atlas settings contract version implemented by preference services. */
export const ATLAS_PREFERENCE_CONTRACT_VERSION = 1 as const

/** Primitive values allowed by the Atlas device-preference contract. */
export type AtlasPreferenceValue = string | boolean

/** Convenience alias for {@link AtlasPreferenceValue}. */
export type PreferenceValue = AtlasPreferenceValue

/** General Atlas saved-preference union compatible with `dsh-atlas-profile`. */
export type SavedPreference<T extends AtlasPreferenceValue = AtlasPreferenceValue> =
  | { readonly state: 'explicit'; readonly value: T }
  | { readonly state: 'inherited'; readonly value?: T }
  | { readonly state: 'unavailable'; readonly reason: string }

/** Resolved saved-preference union produced by local `localStorage` accessors. */
export type ResolvedSavedPreference<T extends AtlasPreferenceValue = AtlasPreferenceValue> =
  | { readonly state: 'explicit'; readonly value: T }
  | { readonly state: 'inherited'; readonly value: T }
  | { readonly state: 'unavailable'; readonly reason: 'storage' | 'invalid' | 'inactive' }

/** Atlas device-preference accessor exposed under `atlas:<package>#<id>`. */
export interface AtlasPreferenceAccessor<T extends AtlasPreferenceValue = AtlasPreferenceValue> {
  read(): ResolvedSavedPreference<T>
  write(value: T): void
  subscribe(listener: () => void): () => void
}

/** Convenience alias for {@link AtlasPreferenceAccessor}. */
export type PreferenceAccessor<T extends AtlasPreferenceValue = AtlasPreferenceValue> = AtlasPreferenceAccessor<T>

/** Options for {@link createAtlasStoredPreference}. */
export interface AtlasStoredPreferenceOptions<T extends AtlasPreferenceValue> {
  readonly key: string
  readonly defaultValue: T
  readonly validate: (value: unknown) => value is T
  readonly parse?: (raw: string) => T | undefined
  readonly format?: (value: T) => string
  readonly label?: string
  readonly storage?: StorageOption
  readonly onWriteFailure?: WriteFailurePolicy
  readonly onAtlasCommit?: (after: { readonly state: 'explicit'; readonly value: T }) => void
  readonly target?: StorageEventTargetLike | null
  readonly listenStorage?: boolean
}

/** Combined local UI store and Atlas readback-verified accessor for one preference key. */
export interface AtlasStoredPreference<T extends AtlasPreferenceValue> extends ReadablePreference<T> {
  readonly key: string
  getSaved(): ResolvedSavedPreference<T>
  set(next: T): boolean
  sync(key?: string | null): void
  readonly accessor: AtlasPreferenceAccessor<T>
  dispose(): void
}

/** Compare two saved-preference snapshots for structural equality. */
export function sameSavedPreference(a?: SavedPreference, b?: SavedPreference): boolean {
  if (!a && !b) return true
  if (!a || !b || a.state !== b.state) return false
  if (a.state === 'unavailable' && b.state === 'unavailable') return a.reason === b.reason
  return 'value' in a && 'value' in b && a.value === b.value
}

/** Compatibility alias for {@link sameSavedPreference}. */
export const sameSaved = sameSavedPreference

/** Return the value displayed by local UI, falling back only when storage is unavailable. */
export function displayedSavedPreference<T extends AtlasPreferenceValue>(
  saved: ResolvedSavedPreference<T>,
  fallback: T,
): T {
  return saved.state === 'unavailable' ? fallback : saved.value
}

/** Read and classify one raw `localStorage` entry as `explicit`, `inherited`, or `unavailable`. */
export function readStoredSavedPreference<T extends AtlasPreferenceValue>(
  storage: PreferenceStorageLike | undefined,
  key: string,
  fallback: T,
  parse: (raw: string) => T | undefined,
): ResolvedSavedPreference<T> {
  try {
    const raw = storage?.getItem(key)
    if (raw === null) return { state: 'inherited', value: fallback }
    if (raw === undefined) return { state: 'unavailable', reason: 'storage' }
    const parsed = parse(raw)
    return parsed !== undefined
      ? { state: 'explicit', value: parsed }
      : { state: 'unavailable', reason: 'invalid' }
  } catch {
    return { state: 'unavailable', reason: 'storage' }
  }
}

function defaultParse<T extends AtlasPreferenceValue>(
  defaultValue: T,
  validate: (value: unknown) => value is T,
): (raw: string) => T | undefined {
  if (typeof defaultValue === 'boolean') {
    return raw => {
      const candidate = raw === 'true' ? true : raw === 'false' ? false : undefined
      return candidate !== undefined && validate(candidate) ? candidate : undefined
    }
  }
  return raw => (validate(raw) ? raw : undefined)
}

/**
 * Create a single-key preference store paired with a readback-verified Atlas
 * accessor, maintaining isolated UI and Atlas listener sets plus disposal fencing.
 */
export function createAtlasStoredPreference<T extends AtlasPreferenceValue>(
  options: AtlasStoredPreferenceOptions<T>,
): AtlasStoredPreference<T> {
  const {
    key,
    defaultValue,
    validate,
    parse = defaultParse(defaultValue, validate),
    format = (value: T) => String(value),
    label = key,
    onWriteFailure = 'temporary',
    onAtlasCommit,
    listenStorage = false,
  } = options

  const getStorage = () => resolveLocalStorage(options.storage)
  const readStored = (): ResolvedSavedPreference<T> =>
    readStoredSavedPreference(getStorage(), key, defaultValue, parse)

  let saved: ResolvedSavedPreference<T> = readStored()
  let current: T = displayedSavedPreference(saved, defaultValue)
  let active = true
  const uiListeners = new Set<() => void>()
  const atlasListeners = new Set<() => void>()

  const publish = (nextSaved: ResolvedSavedPreference<T>, nextCurrent: T): void => {
    const savedChanged = !sameSavedPreference(nextSaved, saved)
    const uiChanged = nextCurrent !== current
    saved = nextSaved
    current = nextCurrent
    if (uiChanged) notifyPreferenceListeners(uiListeners)
    if (savedChanged) notifyPreferenceListeners(atlasListeners)
  }

  const persist = (next: T): boolean => {
    const storage = getStorage()
    if (!storage) return false
    try {
      storage.setItem(key, format(next))
      return true
    } catch {
      return false
    }
  }

  const sync = (changedKey: string | null = null): void => {
    if (!active) return
    if (changedKey !== null && changedKey !== key) return
    const nextSaved = readStored()
    publish(nextSaved, displayedSavedPreference(nextSaved, defaultValue))
  }

  const unwatch = listenStorage
    ? watchStorageKeys([key], changedKey => sync(changedKey), options.target)
    : () => {}

  const accessor: AtlasPreferenceAccessor<T> = {
    read() {
      return active ? readStored() : { state: 'unavailable', reason: 'inactive' }
    },
    write(next) {
      if (!active) throw new Error(`Inactive ${label}`)
      if (!validate(next)) throw new TypeError(`Invalid ${label}: ${String(next)}`)
      const before = readStored()
      if (before.state === 'unavailable') throw new Error(`${label} storage unavailable`)
      if (before.state !== 'explicit' || before.value !== next) {
        if (!persist(next)) throw new Error(`${label} write failed`)
      }
      const after = readStored()
      if (!active || after.state !== 'explicit' || after.value !== next) {
        throw new Error(`${label} write unverified`)
      }
      if (onAtlasCommit) onAtlasCommit(after)
      publish(after, after.value)
    },
    subscribe(listener) {
      if (!active) throw new Error(`Inactive ${label}`)
      atlasListeners.add(listener)
      return () => { atlasListeners.delete(listener) }
    },
  }

  return {
    key,
    getSnapshot: () => current,
    getSaved: () => (active ? saved : { state: 'unavailable', reason: 'inactive' }),
    subscribe(listener) {
      if (!active) return () => {}
      uiListeners.add(listener)
      return () => { uiListeners.delete(listener) }
    },
    set(next) {
      if (!active || !validate(next)) return false
      const persisted = persist(next)
      const nextSaved = persisted ? readStored() : saved
      if (persisted || onWriteFailure === 'temporary') {
        publish(nextSaved, next)
      }
      return persisted && nextSaved.state === 'explicit' && nextSaved.value === next
    },
    sync,
    accessor,
    dispose() {
      if (!active) return
      active = false
      unwatch()
      uiListeners.clear()
      atlasListeners.clear()
    },
  }
}

/** Build the canonical Cordis service key for an Atlas device preference item. */
export function atlasServiceName(ownerPackage: string, localId: string): string {
  return `atlas:${ownerPackage}#${localId}`
}

/** Wrap one or more preference accessors in a versioned Atlas preference service payload. */
export function createAtlasPreferenceService<T extends Readonly<Record<string, unknown>>>(
  accessors: T,
): { readonly version: typeof ATLAS_PREFERENCE_CONTRACT_VERSION } & T {
  return { version: ATLAS_PREFERENCE_CONTRACT_VERSION, ...accessors }
}

/** Provide a versioned Atlas device-preference service on a Cordis context. */
export function provideAtlasPreferences<T extends Readonly<Record<string, unknown>>>(
  ctx: { provide(name: string, value: unknown): (() => void) | void },
  ownerPackage: string,
  localId: string,
  accessors: T,
): (() => void) | void {
  return ctx.provide(
    atlasServiceName(ownerPackage, localId),
    createAtlasPreferenceService(accessors),
  )
}
