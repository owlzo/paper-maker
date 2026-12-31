import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hooks } from './raw.mjs'
import { DraftStore } from '../src/drafts.ts'
import { assetsOf, elementMarkdown, elementTex, exampleAsset, isElement } from '../src/paperElements.ts'
import { exampleEquation } from '../src/equation.ts'
const { blankDraft, paperTex, templateIds } = await import('../src/paper.ts')
hooks.deregister()

const eq = { type: 'equation', attrs: { value: exampleEquation } }
const inline = { type: 'inlineEquation', attrs: { value: JSON.stringify(['x=3']) } }
const figure = { type: 'figure', attrs: { asset: exampleAsset, width: 85, caption: 'Signal & noise' } }
const table = { type: 'dataTable', attrs: { cells: [['Method', 'Accuracy'], ['A|B', '87%']], caption: 'A #1' } }
const draft = { ...blankDraft(), doc: { type: 'doc', content: [
  { type: 'paragraph', content: [inline] }, eq, figure, table,
] } }

test('numbered and inline formulas, pictures, and tables use the shared export vocabulary in every layout', () => {
  for (const template of templateIds) {
    const tex = paperTex({ ...draft, template }, [], [])
    for (const text of [
      '\\(x=3\\)', '\\begin{equation}', '\\sqrt{', '\\frac{', '\\begin{figure}[htbp]',
      '\\includegraphics[width=0.85\\linewidth]{pm-image-1.png}', '\\caption{Signal \\& noise}',
      '\\begin{table}[htbp]', '\\caption{A \\#1}', '\\textbf{Method} & \\textbf{Accuracy}', 'A|B & 87\\%',
    ]) assert.ok(tex.includes(text), template + ' ' + text)
  }
  assert.deepEqual(assetsOf(draft.doc), [exampleAsset])
  assert.equal(elementMarkdown(figure, 1), '![Signal & noise](pm-image-1.png)')
  assert.ok(elementMarkdown(table, 1).includes('A\\|B'))
  assert.equal(elementMarkdown(inline, 0), '$x=3$')
})

test('draft validation rejects invalid local image keys, math code, incomplete tables, and misplaced inline nodes', () => {
  for (const node of [
    { ...figure, attrs: { ...figure.attrs, asset: '../file.png' } },
    { ...figure, attrs: { ...figure.attrs, width: 101 } },
    { ...eq, attrs: { value: JSON.stringify(['\\input{paper}']) } },
    { ...table, attrs: { ...table.attrs, cells: [['A'],['B','C']] } },
  ]) {
    assert.equal(isElement(node), false)
    assert.throws(() => paperTex({ ...draft, doc: { type: 'doc', content: [node] } }, [], []))
  }
  const map = new Map()
  const storage = {
    get length() { return map.size }, key: i => [...map.keys()][i] ?? null,
    getItem: key => map.get(key) ?? null, setItem: (key, data) => map.set(key, data),
  }
  const store = new DraftStore(storage)
  const info = store.create('Test', 'Folder', draft)
  assert.deepEqual(store.load(info.id), draft)
  assert.throws(() => store.save(info.id, { ...draft, doc: { type: 'doc', content: [inline] } }))
  assert.deepEqual(store.load(info.id), draft)
})

test('table styles control rule commands and weights in LaTeX exports', () => {
  const styled = (style) => ({ ...table, attrs: { ...table.attrs, style } })
  const three = elementTex(styled({ lines: 'three', outer: 1.25, inner: 0.25, align: 'center', headerBold: true }), 0, s => s)
  assert.ok(three.includes(String.raw`\setlength{\heavyrulewidth}{1.25pt}`))
  assert.ok(three.includes(String.raw`\setlength{\lightrulewidth}{0.25pt}`))
  assert.ok(three.includes(String.raw`\toprule`))
  assert.ok(three.includes(String.raw`\midrule`))
  assert.ok(three.includes(String.raw`\bottomrule`))
  assert.ok(!three.includes(String.raw`\toprule[`))
  assert.ok(three.includes(String.raw`\textbf{Method}`))
  assert.ok(!three.includes(String.raw`\hline`))
  // Zero inner weight removes the header rule entirely.
  const noRule = elementTex(styled({ lines: 'three', outer: 1, inner: 0, align: 'center', headerBold: true }), 0, s => s)
  assert.ok(!noRule.includes(String.raw`\midrule`))
  assert.ok(noRule.includes(String.raw`\toprule`))
  const plain = elementTex(styled({ lines: 'three', outer: 1, inner: 0.5, align: 'center', headerBold: false }), 0, s => s)
  assert.ok(!plain.includes(String.raw`\textbf{Method}`))
  const rule = elementTex(styled({ lines: 'rule', outer: 1.5, inner: 0.25, align: 'left', headerBold: true }), 0, s => s)
  assert.ok(rule.includes(String.raw`\hline\noalign{\hrule height 1.50pt}`))
  assert.ok(rule.includes(String.raw`\hline\noalign{\hrule height 0.25pt}`))
  assert.ok(!rule.includes(String.raw`\toprule`))
  const zero = elementTex(styled({ lines: 'rule', outer: 1, inner: 0, align: 'center', headerBold: true }), 0, s => s)
  assert.ok(!zero.includes(String.raw`\hrule height 0.00pt`))
  assert.equal(zero.match(/\\hline\\noalign\{\\hrule height 1\.00pt\}/g).length, 2)
  const grid = elementTex(styled({ lines: 'grid', outer: 2, inner: 0.5, align: 'center', headerBold: true }), 0, s => s)
  assert.equal(grid.match(/\\hline\\noalign\{\\hrule height 0\.50pt\}/g).length, 1)
  // Old tables without a style attribute default to the booktabs three-line form.
  assert.equal((elementTex(table, 0, s => s).match(/\\toprule/g) ?? []).length, 1)
  assert.equal((elementTex(table, 0, s => s).match(/\\bottomrule/g) ?? []).length, 1)
  // Invalid styles are rejected before export.
  assert.equal(isElement({ ...table, attrs: { ...table.attrs, style: { lines: 'three', outer: 9, inner: 0.5, align: 'center', headerBold: true } } }), false)
  assert.equal(isElement(styled({ lines: 'three', outer: 1, inner: 0.5, align: 'center', headerBold: true })), true)
})
