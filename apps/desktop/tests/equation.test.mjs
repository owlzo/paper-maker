import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  equationTex, equationText, exampleEquation, isEquation, parseEquation, structures, symbols, tokens,
} from '../src/equation.ts'

const save = JSON.stringify
const wrap = (kind, ...args) => ['', [kind, ...args], '']

test('the example round-trips as scaled dot-product attention', () => {
  assert.ok(isEquation(exampleEquation))
  assert.equal(save(parseEquation(exampleEquation)), exampleEquation)
  assert.equal(equationText(exampleEquation), 'A(Q,K,V)=softmax((QKᵀ)/(√(dₖ)))V')
  assert.equal(equationTex(exampleEquation), String.raw`A(Q,K,V)=\mathrm{softmax}\left(\frac{Q{K}^{T}}{\sqrt{{d}_{k}}}\right)V`)
})

test('incomplete arguments have a dialog preview but cannot be inserted or exported', () => {
  for (const row of [[''], ['  '], wrap('frac', ['1'], ['']), wrap('sqrt', wrap('sup', [''], ['2']))]) {
    assert.deepEqual(parseEquation(save(row), true), row)
    assert.equal(isEquation(save(row)), false)
    assert.throws(() => equationTex(save(row)), /公式/)
  }
})

test('every toolbar structure has a valid export with explicit argument boundaries', () => {
  const formats = {
    frac: '\\frac{a}{b}', sqrt: '\\sqrt{a}', sup: '{a}^{b}', sub: '{a}_{b}',
    sum: '\\sum_{a}^{b}', prod: '\\prod_{a}^{b}', int: '\\int_{a}^{b}', group: '\\left(a\\right)',
  }
  for (const [kind, config] of Object.entries(structures)) {
    const args = [['a'], ['b']].slice(0, config.length - 2)
    const value = save(wrap(kind, ...args))
    assert.equal(equationTex(value), formats[kind])
    assert.ok(equationText(value))
    assert.equal(isEquation(save(wrap(kind, ...args, ['c']))), false)
    assert.equal(isEquation(save(wrap(kind, ...args.slice(1)))), false)
  }
  const sequence = save(['S=', ['sum', ['i=1'], ['n']], '', ['sub', ['x'], ['i']], ''])
  assert.equal(equationTex(sequence), 'S=\\sum_{i=1}^{n}{x}_{i}')
  assert.equal(equationText(sequence), 'S=∑ᵢ₌₁ⁿxᵢ')
})

test('the glyph palette and keyboard operators use the same render tokens', () => {
  for (const value of Object.values(symbols).flat()) {
    const [token] = tokens(value)
    assert.equal(token.value, value)
    assert.equal(equationTex(save([value])), token.tex.trimEnd())
  }
  assert.equal(equationTex(save(['αx + β*y - 0.5 ≤ π'])), '\\alpha x+\\beta \\times y-0.5\\leq \\pi')
  assert.deepEqual(tokens('log(x)-1.2').map(t => t.tag), ['mi', 'mo', 'mi', 'mo', 'mo', 'mn'])
  assert.equal(equationTex(save(['x=([a+b]/2)!'])), 'x=([a+b]/2)!')
})

test('untrusted drafts cannot supply commands, environments, markup, or unknown node types', () => {
  const invalid = [
    undefined, null, 1234, true, ['x'], {}, '', 'a=b', 'null', '[]', 'false', '[1]', '[{}]', '["x", "y"]',
    save(['x', ['__proto__', ['a']], '']), save(wrap('constructor', ['x'])), save(wrap('sqrt', 'a')),
    save(wrap('frac', ['a'], null)), save(wrap('input', ['a'])), save(wrap('sqrt', ['<b onclick="x">'])),
    ...['\\input{secret}', '\\end{equation}', '$x$', 'a%b', 'a&b', 'x^2', 'x_i', '{}', '#1', '~', '\n', '\0'].map(t => save([t])),
  ]
  for (const value of invalid) {
    assert.equal(isEquation(value), false)
    assert.equal(parseEquation(value, true), null)
    assert.equal(equationText(value), '')
    assert.throws(() => equationTex(value))
  }
})

test('length, total structures and nesting are bounded for both loaded and edited equations', () => {
  assert.ok(isEquation(save(['ε'.repeat(320)])))
  const many = ['']
  for (let n = 0; n < 40; n++) many.push(['sqrt', ['y']], '')
  assert.ok(isEquation(save(many)))
  let nested = ['x']
  for (let n = 0; n < 8; n++) nested = wrap('group', nested)
  assert.ok(isEquation(save(nested)))
  for (const row of [['x'.repeat(321)], [...many, ['sqrt', ['z']], ''], wrap('sqrt', nested)]) {
    assert.equal(parseEquation(save(row), true), null)
  }
  assert.equal(isEquation(' '.repeat(4096) + save(['a'])), false)
})
