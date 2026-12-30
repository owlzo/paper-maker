import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { registerHooks } from 'node:module'
import { createPinia } from 'pinia'
import { nextTick } from 'vue'

// Match Vite's extensionless TS and JSON imports for this store.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (['./biblio', './drafts'].includes(specifier)) return next(specifier + '.ts', context)
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('.json')) return next(url, { ...context, importAttributes: { type: 'json' } })
    return next(url, context)
  },
})
globalThis.isTauri = true
const { useLibrary } = await import('../src/library.ts')
hooks.deregister()

async function library(storage = new Map()) {
  const reads = []
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return storage.size },
    key: i => [...storage.keys()][i],
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } })
  globalThis.window = { __TAURI_INTERNALS__: {
    invoke(cmd, args) {
      if (cmd === 'storage_path') return '/papers'
      if (cmd === 'entries') return ['a', 'b', 'c'].map(id => ({ id, kind: 'pdf', project: 'AI' }))
      if (cmd === 'read_blob') { reads.push(args.id); return new ArrayBuffer(8) }
      assert.equal(cmd, 'save_entries')
    },
  } }
  const lib = useLibrary(createPinia())
  await lib.init()
  const draft = name => lib.addDraft(name, 'AI', { title: name, doc: { type: 'doc' } }).id
  return { lib, reads, draft }
}

test('close others targets the clicked tab, releases only closed blobs and preserves every paper', async () => {
  const { lib, reads, draft } = await library()
  const first = lib.current.url
  await lib.open('b')
  const second = lib.current.url
  const id = draft('Methods')
  lib.cite('b', id)
  lib.close('b', 'others')
  assert.deepEqual(lib.tabs, ['b'])
  assert.equal(lib.active, 'b')
  assert.equal(lib.pending, undefined)
  assert.equal(resolveObjectURL(first), undefined)
  assert.ok(resolveObjectURL(second))
  assert.deepEqual(reads, ['a', 'b'])
  assert.equal(lib.loadDraft(id).title, 'Methods')
  assert.equal(lib.trash.length, 0)
  await lib.reopen()
  assert.equal(lib.active, id)
  lib.close('library', 'all')
})

test('close right keeps a view to the left, or selects the clicked tab when closing the active view', async () => {
  const { lib, draft } = await library()
  await lib.open('b')
  await lib.open(draft('One'))
  await lib.open('a')
  lib.close('b', 'right')
  assert.deepEqual(lib.tabs, ['a', 'b'])
  assert.equal(lib.active, 'a')
  await lib.reopen()
  lib.close('b', 'right')
  assert.equal(lib.active, 'b')
  lib.close('missing', 'others')
  lib.close('b', 'right')
  assert.deepEqual(lib.tabs, ['a', 'b'])
  lib.close('library', 'all')
})

test('close all returns to the pinned library and closed drafts stay off the strip after restart', async () => {
  const storage = new Map()
  const { lib, draft } = await library(storage)
  const one = draft('One')
  const two = draft('Two')
  await lib.open(one)
  await lib.open(two)
  assert.deepEqual(JSON.parse(storage.get('pm.writing.tabs')), [one, two])
  lib.close('library', 'all')
  assert.equal(lib.active, 'library')
  assert.equal(lib.current, undefined)
  assert.deepEqual(lib.tabs, [])
  await nextTick()
  const { lib: restarted } = await library(storage)
  assert.deepEqual(restarted.tabs, ['a'])
  assert.equal(restarted.canReopen, false)
  assert.equal(restarted.loadDraft(one).title, 'One')
  assert.equal(restarted.loadDraft(two).title, 'Two')
  restarted.close('library', 'all')
})

test('closing a paper prefers another paper and reopening skips deleted manuscripts', async () => {
  const { lib, draft } = await library()
  const one = draft('One')
  const two = draft('Two')
  await lib.open(one)
  await lib.open(two)
  await lib.open(one)
  lib.close(one)
  assert.equal(lib.active, two)
  lib.updateDraft(one, { deleted: true })
  lib.updateDraft(two, { deleted: true })
  assert.equal(lib.active, 'a')
  assert.equal(lib.canReopen, false)
  lib.close('a')
})

test('late reads and metadata saves never reinstate a closed PDF or a revoked blob', async () => {
  const { lib } = await library()
  const save = lib.toggleStar(lib.current)
  const read = lib.open('c')
  lib.close('library', 'all')
  await Promise.all([read, save])
  assert.deepEqual(lib.tabs, [])
  assert.equal(lib.active, 'library')
  assert.ok(lib.items.every(item => !item.url))
  assert.equal(lib.items[0].star, true)
})
