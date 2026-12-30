import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hooks } from './raw.mjs'
import { crossReference, crossTargets, prepareElements, resolveCrossReference } from '../src/crossReferences.ts'
import { DraftStore } from '../src/drafts.ts'
import { elementMarkdown, exampleAsset } from '../src/paperElements.ts'
const { blankDraft, paperTex } = await import('../src/paper.ts')
hooks.deregister()

const paragraph = (...content) => ({ type: 'paragraph', content })
const paper = (...content) => ({ ...blankDraft(), template: 'ieee', doc: { type: 'doc', content } })
const figure = uid => ({ type: 'figure', attrs: { uid, asset: exampleAsset, width: 80, caption: 'Weights' } })
const a = 'a'.repeat(32), b = 'b'.repeat(32), c = 'c'.repeat(32)
const tex = draft => paperTex(draft, [], [])

test('inserting and moving identical images updates all links, including forward references', () => {
  const first = figure(a), last = figure(b)
  const draft = paper(paragraph(crossReference(b)), first, last, paragraph(crossReference(b), crossReference(a)))
  const blocks = draft.doc.content
  function labels() {
    const targets = crossTargets(draft)
    return blocks.flatMap(block => block.content ?? []).map(link => resolveCrossReference(link, targets).label)
  }
  assert.deepEqual(labels(), ['Fig. 2', 'Fig. 2', 'Fig. 1'])
  blocks.splice(2, 0, figure(c))
  assert.deepEqual(labels(), ['Fig. 3', 'Fig. 3', 'Fig. 1'])
  const source = tex(draft)
  assert.equal(source.split('\\ref{pmfig-' + b + '}').length - 1, 2)
  assert.ok(source.includes('pm-image-3.png}\n\\caption{Weights}\n\\label{pmfig-' + b + '}'))
  blocks.splice(1, 3, last, first, figure(c))
  assert.deepEqual(labels(), ['Fig. 1', 'Fig. 1', 'Fig. 2'])
  blocks.splice(1, 1)
  assert.equal(crossTargets(draft).get(a).label, 'Fig. 1')
  assert.throws(labels, /失效/)
  assert.throws(() => tex(draft), /失效/)
  blocks.splice(1, 0, last)
  assert.deepEqual(labels(), ['Fig. 1', 'Fig. 1', 'Fig. 2'])
})

test('numbering is independent by kind and follows the selected layout and manuscript language', () => {
  const value = JSON.stringify(['x=1'])
  const table = uid => ({ type: 'dataTable', attrs: { uid, caption: 'Scores', cells: [['A'], ['1']] } })
  const draft = paper(paragraph({ type: 'inlineEquation', attrs: { value } }, ...[a,b,c].map(crossReference)),
    table('d'.repeat(32)), { type: 'equation', attrs: { uid: a, value } }, figure(b), table(c))
  const labels = () => [a,b,c].map(id => crossTargets(draft).get(id).label)
  assert.deepEqual(labels(), ['Eq. (1)', 'Fig. 1', 'Table II'])
  const caption = block => crossTargets(draft).get(block.attrs.uid).captionLabel
  const [, ,eq, fig, tbl] = draft.doc.content
  assert.ok(elementMarkdown(eq, 0, caption(eq)).includes('\\tag{1}'))
  assert.ok(elementMarkdown(fig, 1, caption(fig)).endsWith('Fig. 1. Weights'))
  assert.ok(elementMarkdown(tbl, 1, caption(tbl)).startsWith('Table II. Scores'))
  const source = tex(draft)
  assert.ok(source.includes('Eq.~(\\ref{pmeq-' + a + '})'))
  assert.ok(source.includes('\\begin{equation}\n\\label{pmeq-' + a + '}'))
  assert.ok(source.includes('\\caption{Scores}\n\\label{pmtab-' + c + '}'))
  draft.template = 'plain'
  assert.deepEqual(labels(), ['Eq. (1)', 'Figure 1', 'Table 2'])
  draft.title = '实验结果'
  assert.deepEqual(labels(), ['式 (1)', '图 1', '表 2'])
  assert.ok(tex(draft).includes('\n\\pmchineselabels\n'))
  assert.ok(tex(draft).includes('表~\\ref{pmtab-' + c + '}'))
})

test('old elements receive stable IDs, cut preserves them and copy relinks only copied pairs', () => {
  const old = figure()
  prepareElements([old])
  const id = old.attrs.uid
  assert.ok(crossTargets(paper(old)).has(id))
  const group = [paragraph(crossReference(id), crossReference(b)), old]
  const cut = structuredClone(group)
  prepareElements(cut, new Set([b]))
  assert.deepEqual(cut, group)
  const copy = structuredClone(group)
  prepareElements(copy, new Set([id, b]))
  const newId = copy[1].attrs.uid
  assert.notEqual(newId, id)
  assert.deepEqual(copy[0], paragraph(crossReference(newId), crossReference(b)))
  assert.equal(crossTargets(paper(...copy, ...group, figure(b))).get(id).label, 'Fig. 2')
})

test('drafts preserve links across saves and reject malformed targets without overwriting a good copy', () => {
  const data = new Map()
  const store = new DraftStore({
    get length() { return data.size }, key: i => [...data.keys()][i] ?? null,
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
  })
  const draft = paper(paragraph(crossReference(a)), figure(a))
  const { id } = store.create('Test', 'Folder', draft)
  store.save(id, paper(paragraph(crossReference(a))))
  assert.throws(() => tex(store.load(id)), /失效/)
  store.save(id, draft)
  const bad = a + '}\\input{file}'
  for (const invalid of [paper(figure(bad)), paper(paragraph(crossReference(bad)), figure(a))]) {
    assert.throws(() => store.save(id, invalid))
    assert.throws(() => tex(invalid))
  }
  assert.deepEqual(store.load(id), draft)
})
