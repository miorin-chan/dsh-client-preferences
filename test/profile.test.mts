import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import test from 'node:test'
import { createProfilePreferences, type ProfileForm, type ProfileFields } from '../dist/profile.js'

interface Values { visible: boolean; mode: 'all' | 'few' }
const defaults: Values = { visible: true, mode: 'all' }
function fields(old: Partial<Values> = {}): ProfileFields<Values> {
  return {
    visible: { defaultValue: true, validate: (v): v is boolean => typeof v === 'boolean',
      readLegacy: () => old.visible, clearLegacy: () => { delete old.visible } },
    mode: { defaultValue: 'all', validate: (v): v is Values['mode'] => v === 'all' || v === 'few',
      readLegacy: () => old.mode, clearLegacy: () => { delete old.mode } },
  }
}
type Snapshot = ReturnType<ProfileForm<Values>['getSnapshot']>
function host(initial: Partial<Snapshot> = {}) {
  let view: Snapshot = { status: 'ready', value: defaults, base: defaults, user: undefined, revision: 7, writable: true, ...initial }
  const listeners = new Set<() => void>()
  const calls: Parameters<ProfileForm<Values>['mutate']>[] = []
  function publish(update: Partial<Snapshot>) {
    view = { ...view, ...update }
    for (const notify of listeners) notify()
  }
  const form: ProfileForm<Values> = {
    getSnapshot: () => view,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    async mutate(ops, rev) {
      calls.push([ops, rev])
      await settle()
      if (rev !== undefined && rev !== view.revision) return false
      const patch = Object.fromEntries(ops.map(op => [op.path[0], op.value]))
      publish({ value: { ...defaults, ...view.value, ...patch }, user: { ...Object(view.user), ...patch }, revision: view.revision! + 1 })
      return true
    },
  }
  return { form, calls, publish, listeners }
}

test('one fenced write waits for readiness and acknowledgement before publishing or retiring old fields', async () => {
  const { form, calls, publish } = host({ status: 'loading', value: undefined })
  const old: Partial<Values> = { visible: false, mode: 'few' }
  const store = createProfilePreferences(form, fields(old))
  assert.deepEqual(store.getSnapshot(), old)
  assert.equal(calls.length, 0)
  publish({ status: 'ready', value: defaults })
  assert.equal(store.isReady(), false)
  assert.equal(store.isWritable(), false)
  assert.equal(await store.set('visible', true), false)
  assert.deepEqual(old, { visible: false, mode: 'few' })
  assert.deepEqual(calls, [[[
    { op: 'set', path: ['visible'], value: false },
    { op: 'set', path: ['mode'], value: 'few' },
  ], 7]])
  await settle()
  assert.equal(store.isReady(), true)
  assert.deepEqual(old, {})
  assert.deepEqual(store.getSnapshot(), { visible: false, mode: 'few' })
  store.dispose()
})

test('existing explicit defaults and non-default inheritance win independently over local values', () => {
  const { form, calls } = host({ user: { visible: true }, value: { visible: true, mode: 'few' } })
  const old: Partial<Values> = { visible: false, mode: 'all' }
  const store = createProfilePreferences(form, fields(old))
  assert.deepEqual(store.getSnapshot(), { visible: true, mode: 'few' })
  assert.equal(calls.length, 0)
  assert.deepEqual(old, { visible: false, mode: 'all' })
  store.dispose()
})

test('a removed local choice cannot seed a delayed form while another field migrates', async () => {
  const { form, calls, publish } = host({ status: 'loading' })
  const old: Partial<Values> = { visible: false, mode: 'few' }
  const store = createProfilePreferences(form, fields(old))
  delete old.visible
  publish({ status: 'ready' })
  assert.deepEqual(calls, [[[{ op: 'set', path: ['mode'], value: 'few' }], 7]])
  await settle()
  assert.deepEqual(old, {})
  store.dispose()
})

test('only matching explicit values retire old fields', async () => {
  const inherited = { ...defaults, mode: 'few' as const }
  const { form, calls } = host({ base: inherited, value: inherited })
  const old: Partial<Values> = { visible: false, mode: 'few' }
  const store = createProfilePreferences(form, fields(old))
  await settle()
  assert.deepEqual(old, { mode: 'few' })
  assert.deepEqual(calls, [[[{ op: 'set', path: ['visible'], value: false }], 7]])
  store.dispose()
})

test('a competing client cannot replace the winning values or discard its own conflicting copy', async () => {
  const { form, calls } = host()
  const first = createProfilePreferences(form, fields({ mode: 'few' }))
  const secondOld: Partial<Values> = { mode: 'all' }
  const second = createProfilePreferences(form, fields(secondOld))
  await settle()
  assert.deepEqual(calls.map(([, rev]) => rev), [7, 7])
  assert.equal(second.getSnapshot().mode, 'few')
  assert.equal(secondOld.mode, 'all')
  assert.equal(second.isReady(), true)
  first.dispose()
  second.dispose()
})

test('read-only, invalid and blocked browser values cannot create overrides', () => {
  const { form, calls, publish } = host({ writable: false })
  const spec = fields({ visible: false })
  const store = createProfilePreferences(form, { ...spec, mode: { ...spec.mode, readLegacy() { throw Error('blocked') } } })
  assert.equal(store.isWritable(), false)
  assert.equal(calls.length, 0)
  store.dispose()
  publish({ writable: true })
  const clean = createProfilePreferences(form, fields({ mode: 'invalid' } as unknown as Values))
  assert.deepEqual(clean.getSnapshot(), defaults)
  assert.equal(calls.length, 0)
  clean.dispose()
})

test('transport failure leaves old data intact and allows subsequent explicit edits', async () => {
  const { form, calls, publish } = host()
  const save = form.mutate
  form.mutate = async () => { throw Error('offline') }
  const old = { visible: false }
  const store = createProfilePreferences(form, fields(old))
  await settle()
  assert.equal(old.visible, false)
  assert.equal(store.isReady(), true)
  assert.deepEqual(store.getSnapshot(), defaults)
  assert.equal(await store.set('visible', false), false)
  form.mutate = save
  publish({ revision: 8 })
  assert.equal(calls.length, 0)
  assert.equal(await store.set('visible', false), true)
  assert.deepEqual(old, {})
  store.dispose()
})

test('updates validate the entire patch, follow remote changes and stop after disposal', async () => {
  const { form, calls, publish, listeners } = host()
  const store = createProfilePreferences(form, fields())
  const initial = store.getSnapshot()
  let changes = 0
  store.subscribe(() => { changes++ })
  publish({ revision: 9 })
  assert.equal(initial, store.getSnapshot())
  assert.equal(await store.update({ visible: false, mode: 'bad' } as unknown as Values), false)
  assert.equal(await store.update({ other: true } as Partial<Values>), false)
  assert.equal(calls.length, 0)
  assert.equal(await store.update({ visible: false, mode: 'few' }), true)
  assert.equal(changes, 1)
  publish({ value: defaults })
  assert.equal(changes, 2)
  store.dispose()
  assert.equal(listeners.size, 0)
  assert.equal(await store.set('mode', 'few'), false)
  assert.equal(calls.length, 1)
})
