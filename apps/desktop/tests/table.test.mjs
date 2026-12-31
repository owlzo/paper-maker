import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isTable, pasteTable, resizeTable } from '../src/table.ts'

test('table accepts a header, data and blank cells up to the editor limits', () => {
  assert.ok(isTable([['标题'], ['']]))
  assert.ok(isTable([['A', 'B'], ['1.23', '± 0.5']]))
  assert.ok(isTable(resizeTable([['a'.repeat(500)]], 18, 8)))
})

test('malformed or oversized tables cannot become editable manuscript data', () => {
  const invalid = [
    null, {}, 'a', [], [[]], [[], []], [['header']], [['a'], ['b', 'c']],
    [null, ['b']], [['a'], 42], [['a'], [{}]], [['a'], [1]], [['a'], new Array(1)],
    [['a'], ['a\nline']], [['a'], ['a\tfield']], [['a'], ['\x00']], [['a'], ['a'.repeat(501)]],
    new Array(19).fill(['a']), [new Array(9).fill('a'), new Array(9).fill('b')],
  ]
  for (const value of invalid) assert.equal(isTable(value), false)
})

test('growing or shrinking retains the upper-left region without mutating the original', () => {
  const input = [['Model', 'Score'], ['Base', '75']]
  const larger = resizeTable(input, 3, 3)
  assert.deepEqual(larger, [['Model', 'Score', ''], ['Base', '75', ''], ['', '', '']])
  larger[0][0] = 'Method'
  assert.equal(input[0][0], 'Model')
  assert.deepEqual(resizeTable(larger, 2, 1), [['Method'], ['Base']])
  for (const [r, c] of [[1, 1], [2, 0], [19, 1], [2, 9], [2.5, 2], [2, NaN]]) {
    assert.throws(() => resizeTable(input, r, c))
  }
})

test('Excel paste starts at the active cell, grows the grid and counts only changed non-empty cells', () => {
  const original = [['Method', 'A', 'B'], ['Default', '1', '4']]
  const result = pasteTable(original, '1\t7\t\r\n2\t\t5\r\n', 1, 1)
  assert.deepEqual(result, {
    cells: [['Method', 'A', 'B', ''], ['Default', '1', '7', ''], ['', '2', '', '5']],
    overwritten: 1,
  })
  assert.deepEqual(original, [['Method', 'A', 'B'], ['Default', '1', '4']])
})

test('quoted tabs, multiline labels, escaped quotes and empty fields keep the right coordinates', () => {
  const text = 'A\tB\tC\r\n"one\r\ntwo"\t"say ""yes"""\t"x\ty"\r\n\t\t\r\n'
  const { cells } = pasteTable([[''], ['']], text, 0, 0)
  assert.deepEqual(cells, [['A', 'B', 'C'], ['one two', 'say "yes"', 'x y'], ['', '', '']])
  assert.ok(isTable(cells))
})

test('an unsafe or overflowing paste rejects the whole operation instead of silently clipping data', () => {
  const target = resizeTable([], 18, 8)
  target[17][7] = 'keep'
  for (const text of ['a\tb', 'a\rb', 'a'.repeat(501), '"open', 'a\x00', '\t'.repeat(200000)]) {
    assert.throws(() => pasteTable(target, text, 17, 7))
    assert.equal(target[17][7], 'keep')
  }
  assert.throws(() => pasteTable(target, 'a', -1, 0))
  assert.throws(() => pasteTable(target, 'a', 0, 0.5))
  assert.equal(pasteTable(target, 'x\r\n', 17, 7).cells[17][7], 'x')
})

test('table style defaults to a classic three-line table and validates bounded rule weights', async () => {
  const { defaultTableStyle, isTableStyle, tableStyleOf, tableWeight } = await import('../src/table.ts')
  assert.deepEqual(defaultTableStyle, { lines: 'three', outer: 1, inner: 0.5, align: 'center', headerBold: true })
  assert.deepEqual(tableStyleOf(undefined), defaultTableStyle)
  assert.deepEqual(tableStyleOf({ lines: 'bogus' }), defaultTableStyle)
  assert.ok(isTableStyle(defaultTableStyle))
  for (const bad of [null, {}, { ...defaultTableStyle, lines: 'double' }, { ...defaultTableStyle, outer: 0 },
    { ...defaultTableStyle, outer: 3 }, { ...defaultTableStyle, inner: -0.25 }, { ...defaultTableStyle, inner: 1.75 },
    { ...defaultTableStyle, align: 'right' }, { ...defaultTableStyle, headerBold: 'yes' }, { ...defaultTableStyle, outer: NaN }]) {
    assert.equal(isTableStyle(bad), false)
  }
  for (const mode of ['grid', 'rule']) assert.ok(isTableStyle({ ...defaultTableStyle, lines: mode }))
  assert.equal(tableWeight(0.1, 0.25, 2.5), 0.25)
  assert.equal(tableWeight(9, 0.25, 2.5), 2.5)
  assert.equal(tableWeight(0.6, 0, 1.5), 0.5)
})
