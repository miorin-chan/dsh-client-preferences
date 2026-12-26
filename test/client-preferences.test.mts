import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  ATLAS_PREFERENCE_CONTRACT_VERSION,
  atlasServiceName,
  booleanPreferenceCodec,
  createAtlasPreferenceService,
  createAtlasStoredPreference,
  createJsonPreferencesStore,
  createKeyedPreferencesStore,
  createPreferenceField,
  displayedSavedPreference,
  enumPreferenceCodec,
  jsonPreferenceCodec,
  notifyPreferenceListeners,
  provideAtlasPreferences,
  readStoredSavedPreference,
  resolveLocalStorage,
  sameSavedPreference,
  stringPreferenceCodec,
  watchStorageKeys,
  type PreferenceStorageLike,
  type StorageEventTargetLike,
} from '../dist/index.js'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial))
  let failSet = false
  let ignoreSet = false
  const storage: PreferenceStorageLike = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
      if (failSet) throw new Error('quota exceeded')
      if (!ignoreSet) data.set(key, value)
    },
    removeItem: key => {
      data.delete(key)
    },
  }
  return {
    data,
    storage,
    setFail: (next: boolean) => { failSet = next },
    setIgnore: (next: boolean) => { ignoreSet = next },
  }
}

function fakeEventTarget() {
  const listeners = new Set<(event: StorageEvent) => void>()
  const target: StorageEventTargetLike = {
    addEventListener: (_type, listener) => { listeners.add(listener) },
    removeEventListener: (_type, listener) => { listeners.delete(listener) },
  }
  return {
    target,
    get size() { return listeners.size },
    emit: (key: string | null) => {
      const event = { key } as StorageEvent
      for (const listener of [...listeners]) listener(event)
    },
  }
}

test('resolveLocalStorage handles explicit null, static storage, and throwing getters', () => {
  const mem = memoryStorage()
  assert.equal(resolveLocalStorage(null), undefined)
  assert.equal(resolveLocalStorage(mem.storage), mem.storage)
  assert.equal(resolveLocalStorage(() => { throw new Error('blocked') }), undefined)
})

test('codecs parse legacy values and support removeWhenNull JSON encoding', () => {
  const boolDefault = booleanPreferenceCodec(false)
  assert.equal(boolDefault.parse('true'), true)
  assert.equal(boolDefault.parse('1'), true)
  assert.equal(boolDefault.parse('false'), false)
  assert.equal(boolDefault.parse('0'), false)
  assert.equal(boolDefault.parse('bogus'), false)
  assert.equal(boolDefault.format(true), 'true')
  assert.equal(booleanPreferenceCodec(true, 'binary').format(false), '0')

  const modeCodec = enumPreferenceCodec(['narrow', 'always'] as const, 'narrow')
  assert.equal(modeCodec.parse('always'), 'always')
  assert.equal(modeCodec.parse('wide'), 'narrow')

  const strCodec = stringPreferenceCodec('en', value => value.length <= 4)
  assert.equal(strCodec.parse('zh'), 'zh')
  assert.equal(strCodec.parse('too-long'), 'en')

  const nullableJson = jsonPreferenceCodec<{ name: string } | null>(
    raw => (raw && typeof raw === 'object' && 'name' in raw && typeof raw.name === 'string'
      ? { name: raw.name }
      : null),
    { removeWhenNull: true },
  )
  assert.deepEqual(nullableJson.parse('{"name":"whale"}'), { name: 'whale' })
  assert.equal(nullableJson.parse('{bad json'), null)
  assert.equal(nullableJson.format(null), null)
})

test('createPreferenceField, createJsonPreferencesStore, and createKeyedPreferencesStore sync and honor write failure policies', () => {
  const mem = memoryStorage({
    'p.flag': '1',
    'p.json': '{"sort":"size","enabled":false}',
    'p.nullable': '{"name":"a"}',
  })
  const win = fakeEventTarget()

  const flag = createPreferenceField({
    key: 'p.flag',
    codec: booleanPreferenceCodec(false, 'binary'),
    storage: mem.storage,
    target: win.target,
    onWriteFailure: 'keep',
  })
  assert.equal(flag.getSnapshot(), true)
  mem.setFail(true)
  assert.equal(flag.set(false), false)
  assert.equal(flag.getSnapshot(), true)
  mem.setFail(false)
  assert.equal(flag.set(false), true)
  assert.equal(mem.data.get('p.flag'), '0')

  const seenEvents: (string | null)[] = []
  const unwatch = watchStorageKeys(['p.flag'], key => seenEvents.push(key), win.target)
  win.emit('other')
  mem.data.set('p.flag', '1')
  win.emit('p.flag')
  assert.equal(flag.getSnapshot(), true)
  win.emit(null)
  assert.deepEqual(seenEvents, ['p.flag', null])
  unwatch()
  flag.dispose()

  const jsonStore = createJsonPreferencesStore({
    key: 'p.json',
    storage: mem.storage,
    target: win.target,
    normalize: raw => {
      const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      return {
        sort: obj.sort === 'name' || obj.sort === 'size' ? obj.sort : 'name',
        enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
      }
    },
  })
  assert.deepEqual(jsonStore.getSnapshot(), { sort: 'size', enabled: false })
  assert.equal(jsonStore.update({ enabled: true }), true)
  assert.deepEqual(JSON.parse(mem.data.get('p.json')!), { sort: 'size', enabled: true })
  jsonStore.dispose()

  const keyed = createKeyedPreferencesStore<{
    alpha: boolean
    mode: 'a' | 'b'
    meta: { name: string } | null
  }>({
    keys: { alpha: 'k.alpha', mode: 'k.mode', meta: 'p.nullable' },
    codecs: {
      alpha: booleanPreferenceCodec(true, 'binary'),
      mode: enumPreferenceCodec(['a', 'b'] as const, 'a'),
      meta: jsonPreferenceCodec(
        raw => (raw && typeof raw === 'object' && 'name' in raw && typeof raw.name === 'string'
          ? { name: raw.name }
          : null),
        { removeWhenNull: true },
      ),
    },
    storage: mem.storage,
    target: win.target,
    onWriteFailure: 'temporary',
  })
  assert.deepEqual(keyed.getSnapshot(), { alpha: true, mode: 'a', meta: { name: 'a' } })
  assert.equal(keyed.set('meta', null), true)
  assert.equal(mem.data.has('p.nullable'), false)
  mem.setFail(true)
  assert.equal(keyed.set('mode', 'b'), false)
  assert.equal(keyed.getSnapshot().mode, 'b')
  keyed.dispose()
  assert.equal(win.size, 0)
})

test('createAtlasStoredPreference verifies readback, separates UI/Atlas listeners, and fences disposal', () => {
  const mem = memoryStorage()
  const win = fakeEventTarget()
  const committed: string[] = []
  const uiValues: string[] = []
  const atlasStates: string[] = []

  const pref = createAtlasStoredPreference<'narrow' | 'always'>({
    key: 'dsh.test.scope.v1',
    defaultValue: 'narrow',
    validate: (v): v is 'narrow' | 'always' => v === 'narrow' || v === 'always',
    label: 'scope',
    storage: mem.storage,
    target: win.target,
    listenStorage: true,
    onWriteFailure: 'temporary',
    onAtlasCommit: after => { committed.push(after.value) },
  })

  assert.deepEqual(pref.accessor.read(), { state: 'inherited', value: 'narrow' })
  assert.equal(displayedSavedPreference(pref.getSaved(), 'narrow'), 'narrow')
  assert.equal(sameSavedPreference(
    { state: 'unavailable', reason: 'storage' },
    { state: 'unavailable', reason: 'storage' },
  ), true)
  assert.equal(sameSavedPreference(
    { state: 'unavailable', reason: 'storage' },
    { state: 'unavailable', reason: 'invalid' },
  ), false)

  pref.subscribe(() => { uiValues.push(pref.getSnapshot()) })
  pref.accessor.subscribe(() => { throw new Error('broken atlas listener') })
  pref.accessor.subscribe(() => { atlasStates.push(`${pref.getSaved().state}:${pref.getSnapshot()}`) })

  pref.accessor.write('always')
  assert.deepEqual(committed, ['always'])
  assert.deepEqual(pref.accessor.read(), { state: 'explicit', value: 'always' })
  assert.deepEqual(uiValues, ['always'])
  assert.deepEqual(atlasStates, ['explicit:always'])

  assert.throws(() => pref.accessor.write('invalid' as 'narrow'), TypeError)

  mem.setIgnore(true)
  assert.throws(() => pref.accessor.write('narrow'), /write unverified/)
  mem.setIgnore(false)

  // Local set falls back in-memory when storage fails, returning false.
  mem.setFail(true)
  assert.equal(pref.set('narrow'), false)
  assert.equal(pref.getSnapshot(), 'narrow')
  assert.deepEqual(pref.getSaved(), { state: 'explicit', value: 'always' })
  mem.setFail(false)

  // Corrupt storage reads as unavailable(invalid) for Atlas while UI falls back.
  mem.data.set('dsh.test.scope.v1', 'corrupt')
  win.emit('dsh.test.scope.v1')
  assert.deepEqual(readStoredSavedPreference(mem.storage, 'dsh.test.scope.v1', 'narrow', v =>
    v === 'narrow' || v === 'always' ? v : undefined), { state: 'unavailable', reason: 'invalid' })
  assert.deepEqual(pref.accessor.read(), { state: 'unavailable', reason: 'invalid' })
  assert.equal(pref.getSnapshot(), 'narrow')

  pref.dispose()
  assert.deepEqual(pref.accessor.read(), { state: 'unavailable', reason: 'inactive' })
  assert.throws(() => pref.accessor.write('always'), /Inactive/)
  assert.throws(() => pref.accessor.subscribe(() => {}), /Inactive/)
  assert.equal(win.size, 0)
})

test('provideAtlasPreferences registers versioned atlas:<pkg>#<id> service and notifyPreferenceListeners skips detached items', () => {
  const provided: Array<[string, unknown]> = []
  const ctx = {
    provide(name: string, value: unknown) {
      provided.push([name, value])
      return () => {}
    },
  }
  assert.equal(atlasServiceName('@miorin/dsh-demo', 'display'), 'atlas:@miorin/dsh-demo#display')
  const service = createAtlasPreferenceService({ foo: { read: () => ({ state: 'inherited', value: 'a' }) } })
  assert.equal(service.version, ATLAS_PREFERENCE_CONTRACT_VERSION)
  provideAtlasPreferences(ctx, '@miorin/dsh-demo', 'display', { flag: { read: () => ({ state: 'inherited', value: false }) } })
  assert.equal(provided[0]![0], 'atlas:@miorin/dsh-demo#display')
  assert.equal((provided[0]![1] as { version: number }).version, 1)

  const set = new Set<() => void>()
  const log: string[] = []
  const second = () => { log.push('second') }
  set.add(() => {
    log.push('first')
    set.delete(second)
    throw new Error('boom')
  })
  set.add(second)
  notifyPreferenceListeners(set)
  assert.deepEqual(log, ['first'])
})

test('published dist artifacts contain no @deepseek-ai/* or node:* leaks', async () => {
  const distDir = new URL('../dist/', import.meta.url)
  const files = (await readdir(distDir)).sort()
  assert.ok(files.includes('index.js'))
  assert.ok(files.includes('storage.js'))
  assert.ok(files.includes('atlas.js'))

  for (const file of files) {
    const text = await readFile(join(distDir.pathname, file), 'utf8')
    assert.doesNotMatch(text, /@deepseek-ai\//, `${file} leaked @deepseek-ai/*`)
    assert.doesNotMatch(text, /['"]node:/, `${file} leaked node:*`)
  }
})
