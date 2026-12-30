import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DraftStore } from '../src/drafts.ts'

class MemoryStorage {
  entries = new Map()
  full = false
  get length() { return this.entries.size }
  key(index) { return Array.from(this.entries.keys())[index] ?? null }
  getItem(key) { return this.entries.get(key) ?? null }
  setItem(key, value) {
    if (this.full) throw Error('quota')
    this.entries.set(key, value)
  }
}

const old = 'paper-maker.manuscript.v1'
const sample = 'paper-maker.example.v1'
const draft = {
  title: '实际标题', template: 'lncs', style: 'nature', cursor: 4,
  front: { authors: 'Paper Maker', affiliation: 'Lab', abstract: '摘要', keywords: 'AI' },
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: '第一段' }, { type: 'citation', attrs: { id: 'paper-1', title: 'Example' } },
  ] }] },
}

test('first launch and a legacy empty editor never create a phantom paper', () => {
  const storage = new MemoryStorage()
  storage.setItem(sample, JSON.stringify(draft))
  assert.deepEqual(new DraftStore(storage).list(), [])
  storage.setItem(old, JSON.stringify({ title: '', doc: { type: 'doc', content: [{ type: 'paragraph' }] } }))
  assert.deepEqual(new DraftStore(storage).list(), [])
  assert.equal(storage.length, 2)
})

test('legacy body and citation snapshots migrate once even if the paper is later deleted', () => {
  const storage = new MemoryStorage()
  const raw = JSON.stringify({ title: '', doc: draft.doc, cursor: draft.cursor, style: 'numbers' })
  storage.setItem(old, raw)
  const store = new DraftStore(storage)
  const [info] = store.list()
  assert.equal(info.name, '论文初稿')
  assert.equal(info.project, '未分类')
  assert.deepEqual(store.load(info.id), {
    title: '', doc: draft.doc, cursor: draft.cursor, style: 'numbers', template: 'plain',
    front: { authors: '', affiliation: '', abstract: '', keywords: '' },
  })
  store.update(info.id, { deleted: true })
  store.save(info.id, draft)
  assert.deepEqual(new DraftStore(storage).list(), [{ ...info, deleted: true }])
  assert.equal(store.load(info.id).title, '')
  assert.equal(storage.getItem(old), raw)
})

test('copies have stable independent ids, content and metadata across restarts', () => {
  const storage = new MemoryStorage()
  const store = new DraftStore(storage)
  const a = store.create(' 论文 ', 'AI', draft)
  const b = store.duplicate(a.id)
  const c = store.duplicate(a.id)
  assert.match(b.id, /^draft:/)
  assert.notEqual(a.id, b.id)
  assert.equal(b.name, '论文 副本')
  assert.equal(c.name, '论文 副本（2）')
  assert.deepEqual(store.load(b.id), draft)
  const modified = store.load(b.id)
  modified.doc.content[0].content[0].text = '更新文字'
  modified.cursor = 3
  modified.front.abstract = '更新摘要'
  modified.style = 'apa'
  modified.template = 'plain'
  const moved = store.update(b.id, { name: '新文件名', project: '分享' })
  store.save(b.id, modified)
  const reopened = new DraftStore(storage)
  assert.deepEqual(reopened.load(a.id), draft)
  assert.deepEqual(reopened.load(b.id), modified)
  assert.deepEqual(reopened.list(), [c, moved, a])
})

test('name clashes are folder-specific and restoring never replaces another paper', () => {
  const store = new DraftStore(new MemoryStorage())
  const a = store.create('论文', 'AI', draft)
  const b = store.create('论文', 'ML', draft)
  assert.throws(() => store.create(' ', 'AI', draft), /名称/)
  assert.throws(() => store.create(' 论文 ', 'AI', draft), /同名/)
  assert.throws(() => store.update(a.id, { name: ' ' }), /名称/)
  assert.throws(() => store.update(b.id, { project: 'AI' }), /同名/)
  store.update(a.id, { deleted: true })
  store.update(b.id, { project: 'AI' })
  const restored = store.update(a.id, { deleted: false })
  assert.deepEqual(restored, { ...a, name: '论文（2）' })
  assert.equal(store.list().length, 2)
})

test('quota errors leave the last saved record intact and migration can be retried', () => {
  const storage = new MemoryStorage()
  storage.setItem(old, JSON.stringify(draft))
  storage.full = true
  assert.match(new DraftStore(storage).warning, /旧初稿/)
  assert.equal(storage.getItem(old), JSON.stringify(draft))
  storage.full = false
  const store = new DraftStore(storage)
  const [a] = store.list()
  assert.equal(a.name, draft.title)
  storage.full = true
  assert.throws(() => store.save(a.id, { ...draft, title: '丢失' }), /未保存/)
  assert.throws(() => store.duplicate(a.id), /未保存/)
  assert.throws(() => store.update(a.id, { deleted: true }), /未保存/)
  assert.deepEqual(store.list(), [a])
  assert.deepEqual(store.load(a.id), draft)
})

test('damaged entries stay untouched while other papers remain usable', () => {
  const storage = new MemoryStorage()
  storage.setItem(old, '{bad')
  const store = new DraftStore(storage)
  assert.match(store.warning, /旧初稿/)
  const bad = store.create('原稿', 'AI', draft)
  const key = storage.key(1)
  storage.setItem(key, '{}')
  const good = store.create('新稿', 'AI', draft)
  assert.deepEqual(store.list(), [good])
  assert.throws(() => store.save(bad.id, draft), /损坏/)
  assert.throws(() => store.save('draft:unknown', draft), /找不到/)
  assert.equal(storage.getItem(key), '{}')
  assert.equal(storage.getItem(old), '{bad')
})

test('a malformed legacy paragraph is never opened as an editable blank paper', () => {
  const storage = new MemoryStorage()
  const raw = JSON.stringify({ ...draft, doc: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 17 }] },
  ] } })
  storage.setItem(old, raw)
  const store = new DraftStore(storage)
  assert.match(store.warning, /旧初稿/)
  assert.deepEqual(store.list(), [])
  assert.equal(storage.getItem(old), raw)
  assert.equal(storage.length, 1)
})
