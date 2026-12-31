import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  LAYOUT_FIELDS, LAYOUT_GROUPS, deleteLayoutPreset, editorVars, effectiveLayout, isValidLayoutValue,
  latexLayoutPreamble, layoutDefaults, listLayoutPresets, previewVars, saveLayoutPreset, savedLayout,
} from '../src/layoutTokens.ts'

class MemoryStorage {
  entries = new Map()
  get length() { return this.entries.size }
  key(index) { return Array.from(this.entries.keys())[index] ?? null }
  getItem(key) { return this.entries.get(key) ?? null }
  setItem(key, value) { this.entries.set(key, value) }
}
globalThis.localStorage = new MemoryStorage()

test('layout tokens cover every editable property with valid defaults', () => {
  const keys = new Set(LAYOUT_FIELDS.map(field => field.key))
  assert.equal(keys.size, LAYOUT_FIELDS.length, 'no duplicate keys')
  assert.ok(LAYOUT_GROUPS.includes('页面') && LAYOUT_GROUPS.includes('正文') && LAYOUT_GROUPS.includes('章节标题'))
  for (const template of ['plain', 'review', 'ieee', 'ieee-journal', 'elsevier', 'elsevier-5p', 'lncs', 'acm']) {
    const defaults = layoutDefaults(template)
    for (const field of LAYOUT_FIELDS) {
      assert.ok(field.key in defaults, template + ' ' + field.key)
      assert.ok(isValidLayoutValue(field, defaults[field.key]), template + ' ' + field.key)
    }
  }
})

test('saved layout overrides are whitelisted and bounded', () => {
  const good = savedLayout({
    'body.fontSize': 13, 'body.lineHeight': 1.8, 'h2.align': 'center', 'title.italic': true,
    'body.align': 'justify', 'page.marginTop': 42,
  })
  assert.deepEqual(good, {
    'body.fontSize': 13, 'body.lineHeight': 1.8, 'h2.align': 'center', 'title.italic': true,
    'body.align': 'justify', 'page.marginTop': 42,
  })
  assert.deepEqual(savedLayout({
    'body.fontSize': 99, 'body.lineHeight': NaN, 'h2.align': 'right', 'title.italic': 'yes',
    'evil.key': 1, 'body.fontFamily': 'javascript:alert(1)', 'h3.fontSize': Infinity,
  }), {})
  assert.deepEqual(savedLayout(null), {})
  assert.deepEqual(savedLayout([]), {})
})

test('editor and preview variables are derived from the same effective tokens', () => {
  const tokens = effectiveLayout('plain', { 'body.fontSize': 14, 'body.lineHeight': 2, 'h2.align': 'center' })
  assert.equal(tokens['body.fontSize'], 14)
  assert.equal(tokens['h2.align'], 'center')
  const editor = editorVars(tokens)
  const preview = previewVars(tokens)
  assert.equal(editor['--pm-body-size'], (14 * 4 / 3).toFixed(2) + 'px')
  assert.match(preview['--pm-body-size'], /cqw$/)
  assert.equal(editor['--pm-body-lh'], '2')
  assert.equal(preview['--pm-h2-align'], 'center')
})

test('LaTeX layout preamble only emits the safe spacing subset', () => {
  const overrides = savedLayout({
    'body.fontSize': 14, 'body.lineHeight': 1.8, 'body.paragraphSpacing': 4, 'body.firstLineIndent': 21,
    'page.marginTop': 60, 'title.fontSize': 30, 'h1.fontSize': 20,
  })
  const lines = latexLayoutPreamble(overrides)
  assert.deepEqual(lines, ['\\linespread{1.80}', '\\setlength{\\parindent}{21.00pt}', '\\setlength{\\parskip}{4.00pt}'])
  assert.deepEqual(latexLayoutPreamble({}), [])
  // Unknown or unsafe values are dropped before they can reach TeX.
  assert.deepEqual(latexLayoutPreamble({ 'body.lineHeight': '\\input{x}' }), [])
})

test('custom layout templates persist, apply and can be deleted', () => {
  const first = saveLayoutPreset(' 实验室论文格式 ', 'plain', { 'body.fontSize': 13, 'h2.align': 'center' })
  assert.equal(first.name, '实验室论文格式')
  assert.equal(first.base, 'plain')
  assert.deepEqual(first.tokens, { 'body.fontSize': 13, 'h2.align': 'center' })
  assert.throws(() => saveLayoutPreset('实验室论文格式', 'ieee', {}), /同名/)
  assert.throws(() => saveLayoutPreset('   ', 'ieee', {}), /名称/)
  assert.throws(() => saveLayoutPreset('x'.repeat(41), 'ieee', {}), /40/)
  const second = saveLayoutPreset('IEEE 双栏紧凑', 'ieee', { 'body.lineHeight': 1.4 })
  const list = listLayoutPresets()
  assert.deepEqual(list.map(item => item.name), ['IEEE 双栏紧凑', '实验室论文格式'])
  assert.equal(second.base, 'ieee')
  deleteLayoutPreset(first.id)
  assert.deepEqual(listLayoutPresets().map(item => item.name), ['IEEE 双栏紧凑'])
})

test('draft storage keeps validated layout overrides and drops garbage', async () => {
  const { DraftStore } = await import('../src/drafts.ts')
  const entries = new Map()
  const storage = {
    get length() { return entries.size },
    key: i => [...entries.keys()][i] ?? null,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  }
  const store = new DraftStore(storage)
  const draft = {
    title: 'T', template: 'ieee', style: 'ieee', front: { authors: '', affiliation: '', abstract: '', keywords: '' },
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }] },
    layout: { 'body.fontSize': 13, 'h2.align': 'center', 'bogus.key': 1, 'body.lineHeight': 'huge' },
  }
  const info = store.create('Paper', 'Folder', draft)
  const loaded = store.load(info.id)
  assert.deepEqual(loaded.layout, { 'body.fontSize': 13, 'h2.align': 'center' })
  // A draft without layout stays without the field.
  const plain = store.create('Plain', 'Folder', { ...draft, layout: undefined })
  assert.equal('layout' in store.load(plain.id), false)
})
