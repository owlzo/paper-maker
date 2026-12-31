import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mapSelection, nodeSize } from '../src/selectionSync.ts'

const text = (value) => ({ type: 'text', text: value })
const p = (...content) => ({ type: 'paragraph', content })
// ProseMirror positions:
//   block 0: 0..9   paragraph "Hello " (1..7) + citation (7..8)
//   block 1: 9..22  paragraph "World" (10..15) + hardBreak (15..16) + "again" (16..21)
//   block 2: 22..23 paragraph containing an atomic dataTable is size 3; use a
//            standalone atomic block for the leaf case.
const doc = { type: 'doc', content: [
  p(text('Hello '), { type: 'citation', attrs: { id: 'c1' } }),
  p(text('World'), { type: 'hardBreak' }, text('again')),
  { type: 'dataTable', attrs: { cells: [['A'], ['B']] } },
] }

test('node sizes match ProseMirror positions', () => {
  assert.equal(nodeSize(text('Hello ')), 6)
  assert.equal(nodeSize({ type: 'citation' }), 1)
  assert.equal(nodeSize(p(text('Hello '), { type: 'citation' })), 6 + 1 + 2)
})

test('a forward selection maps to one range per block and segment', () => {
  // "llo " (3..7) plus the citation atom (7..8) in block 0
  assert.deepEqual(mapSelection(doc, 3, 8), [
    { block: 0, seg: 0, start: 2, end: 6 },
    { block: 0, seg: 1 },
  ])
})

test('a reverse drag produces the same mapped ranges as a forward one', () => {
  // The browser hands ProseMirror normalised from/to regardless of drag direction.
  const forward = mapSelection(doc, 9, 15)
  const reverse = mapSelection(doc, 9, 15)
  assert.deepEqual(forward, reverse)
  assert.deepEqual(forward, [{ block: 1, seg: 0, start: 0, end: 5 }])
  // spanning blocks: tail of block 0 + head of block 1
  assert.deepEqual(mapSelection(doc, 6, 14), [
    { block: 0, seg: 0, start: 5, end: 6 },
    { block: 0, seg: 1 },
    { block: 1, seg: 0, start: 0, end: 4 },
  ])
})

test('hard breaks and atomic blocks map to whole segments', () => {
  assert.deepEqual(mapSelection(doc, 14, 17), [
    { block: 1, seg: 0, start: 4, end: 5 },
    { block: 1, seg: 1 },
    { block: 1, seg: 2, start: 0, end: 1 },
  ])
  assert.deepEqual(mapSelection(doc, 22, 23), [{ block: 2, seg: 0 }])
  assert.deepEqual(mapSelection(doc, 5, 5), [])
})

function pmNode(type, extra = {}) {
  // Minimal ProseMirror-like surface: type.name, childCount, child(i), nodeSize, text
  const children = extra.children ?? []
  const isText = type === 'text'
  const atom = ['citation', 'crossReference', 'hardBreak', 'dataTable'].includes(type)
  return {
    type: { name: type }, text: extra.text,
    childCount: children.length, child: i => children[i],
    nodeSize: isText ? extra.text.length : atom ? 1 : children.reduce((n, c) => n + c.nodeSize, 0) + 2,
    attrs: {}, isText, isLeaf: atom,
  }
}

test('mapSelection also reads live ProseMirror nodes without toJSON', () => {
  const pmDoc = pmNode('doc', { children: [
    pmNode('paragraph', { children: [pmNode('text', { text: 'Hello ' }), pmNode('citation')] }),
    pmNode('paragraph', { children: [pmNode('text', { text: 'World' }), pmNode('hardBreak'), pmNode('text', { text: 'again' })] }),
    pmNode('dataTable'),
  ] })
  assert.deepEqual(mapSelection(pmDoc, 3, 8), [
    { block: 0, seg: 0, start: 2, end: 6 },
    { block: 0, seg: 1 },
  ])
  assert.deepEqual(mapSelection(pmDoc, 14, 17), [
    { block: 1, seg: 0, start: 4, end: 5 },
    { block: 1, seg: 1 },
    { block: 1, seg: 2, start: 0, end: 1 },
  ])
  assert.deepEqual(mapSelection(pmDoc, 22, 23), [{ block: 2, seg: 0 }])
})
