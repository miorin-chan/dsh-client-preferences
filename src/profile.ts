import { notifyPreferenceListeners, type ReadablePreference } from './storage.js'

type Scalar = boolean | string | number
type Change = { op: 'set'; path: [string]; value: Scalar }

/** Only the public ConfigForm operations needed by a client preference store. */
export interface ProfileForm<T> {
  getSnapshot(): {
    status: 'loading' | 'ready' | 'unavailable'
    value: T | undefined
    user: unknown
    base: unknown
    writable: boolean
    revision: number | undefined
  }
  subscribe(listener: () => void): () => void
  mutate(ops: readonly Change[], expectedRevision?: number): Promise<boolean>
}

export interface ProfileField<V> {
  readonly defaultValue: V
  readonly validate: (value: unknown) => value is V
  /** Return undefined for missing or corrupt keys, never a synthesized default. */
  readonly readLegacy?: () => unknown
  /** Remove only this field and only if its encoded value is still unchanged. */
  readonly clearLegacy?: (value: V) => void
}

export type ProfileFields<T> = { readonly [K in keyof T]-?: ProfileField<T[K]> }

export interface ProfilePreferences<T extends object> extends ReadablePreference<Readonly<T>> {
  isReady(): boolean
  isWritable(): boolean
  set<K extends keyof T>(key: K, value: T[K]): Promise<boolean>
  update(patch: Partial<T>): Promise<boolean>
  dispose(): void
}

function scalar(value: unknown): value is Scalar {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)
}

function readLegacy<V>(field: ProfileField<V>): V | undefined {
  try {
    const value = field.readLegacy?.()
    if (scalar(value) && field.validate(value)) return value
  } catch { /* Browser storage may be blocked. */ }
  return undefined
}

/** Bind a set of scalar preferences to one Host namespace. The form owns the write queue. */
export function createProfilePreferences<T extends object>(
  form: ProfileForm<T>, fields: ProfileFields<T>,
): ProfilePreferences<T> {
  type Key = Extract<keyof T, string>
  const keys = Object.keys(fields) as Key[]
  const listeners = new Set<() => void>()
  const legacy = new Map<Key, T[Key]>()
  let disposed = false
  let ready = false
  let writable = false
  let migration: 'initial' | 'pending' | 'settled' = 'initial'
  let snapshot: T = {} as T
  for (const key of keys) {
    const field = fields[key]
    const value = readLegacy(field)
    if (value !== undefined) legacy.set(key, value)
    snapshot[key] = value ?? field.defaultValue
  }

  function refresh() {
    if (disposed || migration === 'pending') return
    const view = form.getSnapshot()
    const available = view.status === 'ready' && view.value !== undefined
    const editable = available && view.writable && view.revision !== undefined
    const next = { ...snapshot }
    const changes: Change[] = []
    if (available) for (const key of keys) {
      const field = fields[key]
      const value = view.value?.[key]
      if (!field.validate(value)) {
        console.warn(`Invalid profile preference ${key}, ignoring this field`)
        legacy.delete(key)
        next[key] = field.defaultValue
        continue
      }
      next[key] = value
      const old = legacy.get(key)
      if (old === undefined) continue
      const { user } = view
      if (user !== undefined && (!user || typeof user !== 'object' || Array.isArray(user))) {
        legacy.delete(key)
        continue
      }
      const explicit = user !== undefined && Object.hasOwn(user, key)
      if (explicit || value !== field.defaultValue) {
        legacy.delete(key)
        if (explicit && value === old && Reflect.get(user, key) === old && readLegacy(field) === old) {
          try { field.clearLegacy?.(old) } catch { /* A retained key cannot supersede a Host choice. */ }
        }
      } else if (editable && migration === 'initial' && scalar(old)) {
        if (readLegacy(field) !== old) {
          legacy.delete(key)
          continue
        }
        changes.push({ op: 'set', path: [key], value: old })
        next[key] = old
      }
    }
    if (changes.length) {
      // Fence the first read. Two clients can seed an empty profile, but only one wins.
      migration = 'pending'
      void commit(changes, view.revision).then(saved => {
        migration = 'settled'
        if (!saved && !disposed) {
          console.warn('Profile migration rejected, keeping local preferences:', changes.map(op => op.path[0]))
        }
        refresh()
      })
    }
    const confirmed = available && !changes.length
    const canWrite = confirmed && editable
    const changed = ready !== confirmed || writable !== canWrite || keys.some(k => next[k] !== snapshot[k])
    ready = confirmed
    writable = canWrite
    if (changed) snapshot = next
    if (changed) notifyPreferenceListeners(listeners)
  }

  async function commit(ops: Change[], revision?: number): Promise<boolean> {
    try { return await form.mutate(ops, revision) && !disposed }
    catch { return false }
  }

  async function update(patch: Partial<T>): Promise<boolean> {
    if (disposed || !writable) return false
    const ops: Change[] = []
    for (const key of Object.keys(patch) as Key[]) {
      const value = patch[key]
      if (!Object.hasOwn(fields, key) || !scalar(value) || !fields[key].validate(value)) return false
      ops.push({ op: 'set', path: [key], value })
    }
    return ops.length > 0 && commit(ops)
  }

  const stop = form.subscribe(refresh)
  refresh()
  return {
    getSnapshot: () => snapshot,
    isReady: () => ready && !disposed,
    isWritable: () => writable && !disposed,
    subscribe(listener) {
      if (!disposed) listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(key, value) {
      if (!Object.hasOwn(fields, key)) return Promise.resolve(false)
      const patch: Partial<T> = {}
      patch[key] = value
      return update(patch)
    },
    update,
    dispose() {
      if (disposed) return
      disposed = true
      stop()
      listeners.clear()
    },
  }
}
