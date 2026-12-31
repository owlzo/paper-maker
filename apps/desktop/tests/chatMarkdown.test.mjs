import test from 'node:test'
import assert from 'node:assert/strict'
import { chatTokens, fencedFormula, plainText, tableTsv } from '../src/chatMarkdown.ts'

const blocks = markdown => chatTokens(markdown).filter(t => t.type !== 'space')
const inline = markdown => blocks(markdown)[0].tokens
const math = tokens => tokens.filter(t => t.type === 'formula').map(t => t.text)

test('scientific notation survives emphasis, multilingual text, escapes, links and citations', () => {
  const t = inline(String.raw`在 $d_k=64$ 时，\(\sqrt{d_k}\) 为 **$8$** [B3, B8]。[B1](https://example.org)`)
  assert.deepEqual(math(t), ['d_k=64', String.raw`\sqrt{d_k}`])
  assert.deepEqual(math(t.find(s => s.type === 'strong').tokens), ['8'])
  assert.deepEqual(t.find(s => s.type === 'citation').ids, ['B3','B8'])
  assert.equal(t.find(s => s.type === 'link').type, 'link')
  assert.deepEqual(math(inline('cost $5 or $10. `$x$` and \\$3.')), [])
  assert.deepEqual(math(inline(String.raw`$a_i^* \cdot \text{\$10}$ and $x_{i+1}$`)), [String.raw`a_i^* \cdot \text{\$10}`, 'x_{i+1}'])
})

test('display equations stand alone, including AMS environments and incomplete streams', () => {
  const answer = String.raw`得分
\[
\frac{QK^\top}{\sqrt{d_k}}
\]
继续
$$x_i^2$$
\begin{aligned}
x &= a+b \\
y &= a-b
\end{aligned}
结论`
  const t = blocks(answer)
  assert.deepEqual(t.map(s=>s.type), ['paragraph','formula','paragraph','formula','formula','paragraph'])
  assert.deepEqual(math(t).slice(0,2), [String.raw`\frac{QK^\top}{\sqrt{d_k}}`,'x_i^2'])
  assert.match(t[4].text,/^\\begin\{aligned\}[^]+\\end\{aligned\}$/)
  assert.ok(blocks('$$\na+b')[0].incomplete)
  assert.equal(blocks('$$\na+b\n$$')[0].text,'a+b')
  assert.equal(blocks('$$x\n\n## Next')[1].type,'heading')
  assert.equal(inline('由此得 $$y^2=x$$。')[1].display,true)
})

test('code has priority over math, citations and pipes; math fences opt into typesetting', () => {
  const code = blocks('```python\nx = "$z$ [B7]"  # |v|\n```')[0]
  assert.equal(code.type,'code')
  assert.equal(fencedFormula(code),undefined)
  assert.equal(code.text,'x = "$z$ [B7]"  # |v|')
  assert.equal(fencedFormula(blocks('~~~math\n\\frac{1}{n}\n~~~')[0]).text,'\\frac{1}{n}')
  assert.equal(fencedFormula(blocks('```latex\n\\[x+y\\]\n```')[0]).text,'x+y')
  assert.equal(fencedFormula(blocks('```tex\n\\begin{document}\nx\n\\end{document}\n```')[0]),undefined)
  assert.equal(inline('`$x$ [B3]`')[0].type,'codespan')
})

test('academic tables keep math, code pipes, escapes, alignments and following text in place', () => {
  const raw = [
    '符号如下', '| **名称** | 运算 | 数值 |', '| :--- | :---: | ---: |',
    '| A\\|B | $P(x|y)$ | **0.5** |', '| `a|b` | $|x| + \\|y\\|$ | -0.2 |',
    '| 根号 | \\(\\sqrt{2}\\) | 1.41 |', '下一段。', '\\[z=x+y\\]',
  ].join('\r\n')
  const t=blocks(raw)
  assert.deepEqual(t.map(b=>b.type),['paragraph','table','paragraph','formula'])
  const table=t[1]
  assert.deepEqual(table.align,['left','center','right'])
  assert.deepEqual(math(table.rows[0][1].tokens),['P(x|y)'])
  assert.equal(table.rows[1][0].tokens[0].type,'codespan')
  assert.equal(tableTsv(table),[
    '名称\t运算\t数值','A|B\t$P(x|y)$\t0.5','a|b\t$|x| + \\|y\\|$\t-0.2','根号\t\\(\\sqrt{2}\\)\t1.41',
  ].join('\n'))
  assert.deepEqual(blocks('A | B\n-- | --\nfirst | second')[0].rows[0].map(t=>t.text),['first','second'])
})

test('HTML table values remain text and spreadsheet copy keeps signed numbers', () => {
  const html = '<table><tr><th>A</th><th>B</th></tr><tr><td>a &amp; b</td><td>$x_i$</td></tr></table>'
  assert.equal(tableTsv(blocks(html)[0]), 'A\tB\na & b\t$x_i$')
  const pasted = tableTsv(blocks('|A|B|\n|--|--|\n|=1+1|+9.1%|\n|a<br>b|-0.7|')[0])
  assert.equal(pasted,"A\tB\n'=1+1\t+9.1%\na b\t-0.7")
  assert.equal(plainText('32 &lt; 40 &amp; &#x03B1; &#9999999;'),'32 < 40 & α &#9999999;')
})

test('unfinished replies keep their literal text and can be lexed on every delta', () => {
  const example='## 推导\n$$\\begin{cases}a & x>0 \\\\ b & x\\leq 0\\end{cases}$$\n\n|A|B|\n|--|--|\n|$a$|[B4]|\n\n```python\nprint("ok")\n```'
  for(let end=1;end<=example.length;end++) {
    const parts=chatTokens(example.slice(0,end))
    assert.ok(!parts.some(t=>t.type==='literal'), 'Unexpected parser fallback at offset '+end)
  }
  assert.deepEqual(blocks(example).map(t=>t.type),['heading','formula','table','code'])
})
