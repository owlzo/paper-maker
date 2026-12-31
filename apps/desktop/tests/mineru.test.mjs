import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import {
  assembleContext,
  blocksFromContentList,
  htmlTableToRows,
  parseMarkdownToBlocks,
  parseMinerUPayload,
  parseMinerUZip,
  sectionsOf,
  translatableText,
} from '../src/mineru.ts'
import { latexToMathML, mathPlainPreview } from '../src/latexMath.ts'
import {
  defaults,
  messagesForBlockTranslate,
  messagesForChunks,
  parseTranslatedBlocks,
} from '../src/preferences.ts'

test('parseMinerUZip unpacks content_list.json, html tables, equations, and images safely', () => {
  const contentList = [
    { type: 'header', text: 'Conference 2026', page_idx: 0 },
    { type: 'text', text: '1 Introduction', text_level: 1, page_idx: 0 },
    { type: 'text', text: 'Attention maps a query and a set of key-value pairs to an output.', page_idx: 0 },
    { type: 'equation', text: '$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(\\frac{QK^T}{\\sqrt{d_k}})V$$', page_idx: 1 },
    { type: 'image', img_path: 'images/fig1.png', image_caption: ['Figure 1: Scaled dot-product attention.'], page_idx: 1 },
    {
      type: 'table',
      table_caption: ['Table 1: Benchmark scores.'],
      table_body: '<table><tr><th>Model</th><th>BLEU</th></tr><tr><td>Transformer</td><td>28.4</td></tr></table>',
      page_idx: 2,
    },
  ]
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const zip = zipSync({
    'paper/full.md': strToU8('# 1 Introduction\n\nFallback markdown'),
    'paper/paper_content_list.json': strToU8(JSON.stringify(contentList)),
    'paper/images/fig1.png': fakePng,
  })
  const { doc, images } = parseMinerUZip(zip, 'mineru-cloud')
  assert.equal(doc.source, 'mineru-cloud')
  assert.equal(doc.pageCount, 3)
  assert.equal(images.length, 1)
  assert.equal(images[0].name, 'fig1.png')
  assert.equal(images[0].mime, 'image/png')
  // Header is discarded; 5 semantic blocks remain.
  assert.equal(doc.blocks.length, 5)
  assert.deepEqual(doc.blocks.map(b => b.kind), ['heading', 'text', 'equation', 'image', 'table'])
  assert.equal(doc.blocks[0].page, 1)
  assert.equal(doc.blocks[3].imageName, 'fig1.png')
  assert.equal(doc.blocks[3].caption, 'Figure 1: Scaled dot-product attention.')
  assert.deepEqual(doc.blocks[4].tableRows, [['Model', 'BLEU'], ['Transformer', '28.4']])
  assert.equal(translatableText(doc.blocks[2]), '')
  assert.equal(translatableText(doc.blocks[3]), 'Figure 1: Scaled dot-product attention.')

  const secs = sectionsOf(doc.blocks)
  assert.equal(secs.length, 1)
  assert.equal(secs[0].title, '1 Introduction')
  assert.deepEqual(secs[0].blockIds, ['B1', 'B2', 'B3', 'B4', 'B5'])

  // Context assembly preserves reading order even if selection Set was reversed.
  const ctx = assembleContext('w1', 'Attention', doc.blocks, new Set(['B5', 'B2']))
  assert.deepEqual(ctx.map(c => c.blockId), ['B2', 'B5'])
})

test('parseMinerUZip rejects path traversal entries', () => {
  const evil = zipSync({ '../escape.md': strToU8('# Bad') })
  assert.throws(() => parseMinerUZip(evil), /不安全/)
})

test('parseMinerUPayload supports local FastAPI JSON and plain Markdown fallbacks', () => {
  const jsonPayload = strToU8(JSON.stringify({
    results: {
      demo: {
        md_content: '## Method\n\nWe use $x_i$ to estimate loss.\n\n$$\nL = \\sum_{i=1}^{n} x_i\n$$',
        content_list: [
          { type: 'text', text: 'Method', text_level: 2, page_idx: 0 },
          { type: 'text', text: 'We use $x_i$ to estimate loss.', page_idx: 0 },
          { type: 'equation', text: 'L = \\sum_{i=1}^{n} x_i', page_idx: 0 },
        ],
      },
    },
  }))
  const parsedJson = parseMinerUPayload(jsonPayload, 'mineru-local')
  assert.equal(parsedJson.doc.blocks.length, 3)
  assert.equal(parsedJson.doc.blocks[0].kind, 'heading')
  assert.equal(parsedJson.doc.blocks[2].kind, 'equation')

  const plainMd = strToU8('<!-- page: 2 -->\n# Results\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- First item\n- Second item')
  const parsedMd = parseMinerUPayload(plainMd, 'markdown')
  assert.equal(parsedMd.doc.pageCount, 2)
  assert.deepEqual(parsedMd.doc.blocks.map(b => b.kind), ['heading', 'table', 'list'])
  assert.deepEqual(parsedMd.doc.blocks[1].tableRows, [['A', 'B'], ['1', '2']])
})

test('htmlTableToRows handles colspan and HTML entities', () => {
  const rows = htmlTableToRows('<table><tr><th colspan="2">A &amp; B</th></tr><tr><td>x &lt; 1</td><td>2</td></tr></table>')
  assert.deepEqual(rows, [['A & B', ''], ['x < 1', '2']])
})

test('parseMarkdownToBlocks splits HTML tables embedded in MinerU full.md', () => {
  const { blocks } = parseMarkdownToBlocks('# Intro\n\n<table><tr><th>K</th><th>V</th></tr><tr><td>1</td><td>2</td></tr></table>')
  assert.equal(blocks.length, 2)
  assert.equal(blocks[1].kind, 'table')
  assert.deepEqual(blocks[1].tableRows, [['K', 'V'], ['1', '2']])
})

test('blocksFromContentList handles multiple sections cleanly', () => {
  const { blocks } = blocksFromContentList([
    { type: 'text', text: 'Abstract text before heading.', page_idx: 0 },
    { type: 'text', text: '1 Intro', text_level: 1, page_idx: 0 },
    { type: 'text', text: 'Intro body.', page_idx: 0 },
    { type: 'text', text: '2 Method', text_level: 1, page_idx: 1 },
    { type: 'text', text: 'Method body.', page_idx: 1 },
  ], new Map())
  const secs = sectionsOf(blocks)
  assert.equal(secs.length, 3)
  assert.deepEqual(secs.map(s => s.title), ['开头', '1 Intro', '2 Method'])
  assert.deepEqual(secs[2].blockIds, ['B4', 'B5'])
})

test('latexToMathML converts fractions, roots, Greek symbols, and scripts safely', () => {
  const ast = latexToMathML('\\frac{\\alpha + \\sqrt{d_k}}{x^2}', true)
  assert.equal(ast.tag, 'mrow')
  assert.equal(ast.children?.[0]?.tag, 'mfrac')
  const preview = mathPlainPreview('\\sum_{i=1}^{n} \\alpha_i')
  assert.ok(preview.includes('∑'))
  assert.ok(preview.includes('α'))
})

test('chunk prompts and delimited batch translation parsing round-trip cleanly', () => {
  const msgs = messagesForChunks(defaults, [
    { docTitle: 'Paper', blockId: 'B2', page: 1, section: 'Intro', markdown: 'We propose attention.' },
    { docTitle: 'Paper', blockId: 'B4', page: 2, section: 'Method', markdown: '$$Q K^T$$' },
  ], '解释核心机制', [{ role: 'user', content: '上一轮' }, { role: 'assistant', content: '上轮回答' }])
  assert.equal(msgs.length, 5)
  assert.match(msgs[0].content, /\[B3\]/)
  assert.match(msgs[1].content, /\[B2 · p\.1 · Intro\]/)
  assert.match(msgs[1].content, /\[B4 · p\.2 · Method\]/)

  const trMsgs = messagesForBlockTranslate(defaults, [
    { id: 'B1', text: 'Introduction' },
    { id: 'B2', text: 'We evaluate $d_k = 64$.' },
  ])
  assert.equal(trMsgs.length, 2)
  assert.match(trMsgs[1].content, /<<<BLOCK:B1>>>/)
  const parsed = parseTranslatedBlocks(
    '<<<BLOCK:B1>>>\n引言\n<<<END>>>\n\n<<<BLOCK:B2>>>\n我们评估了 $d_k = 64$。\n<<<END>>>',
    ['B1', 'B2'],
  )
  assert.equal(parsed.get('B1'), '引言')
  assert.equal(parsed.get('B2'), '我们评估了 $d_k = 64$。')

  // Single block fallback when model omits markers.
  const single = parseTranslatedBlocks('这是译文', ['B9'])
  assert.equal(single.get('B9'), '这是译文')
})

test('page boxes support PDF hit testing without guessing coordinates for plain Markdown', async () => {
  const { paperTitleId, hitBlock, pageIndex, blockRect } = await import('../src/readingLayout.ts')
  const { blocks } = blocksFromContentList([
    {type:'text',text:'arXiv:1234.1234',page_idx:0},
    {type:'title',text:'An example paper',page_idx:0,bbox:[100,70,900,320]},
    {type:'text',text:'Author',page_idx:0,bbox:[.15,.12,.18,.22]},
    {type:'footnote',text:'Footnote.',page_idx:0,bbox:[-1,0,40,50]},
    {type:'text',text:'1 Introduction',text_level:1,page_idx:1},
    {type:'code',code_body:'return 1',page_idx:1},
  ],new Map())
  assert.equal(paperTitleId(blocks, 'An example paper'), 'B2')
  assert.equal(paperTitleId(blocks.slice(4), 'A title'), '')
  const pages = pageIndex(blocks)
  assert.equal(pages.size,2)
  assert.equal(hitBlock(pages.get(1),.16,.2).id,'B3')
  assert.equal(hitBlock(pages.get(1),.65,.29).id,'B2')
  assert.equal(hitBlock(pages.get(1),.5,.7),undefined)
  assert.equal(blockRect(blocks[1]).width,'80%')
  assert.equal(blocks[3].bbox,undefined)
  assert.equal(blocks[3].footnote,true)
  assert.equal(translatableText(blocks[5]),'')
  assert.equal(pageIndex(parseMarkdownToBlocks('Body only').blocks).size,0)
})

test('an error page or empty result cannot replace a cached article', () => {
  for (const raw of ['<!DOCTYPE HTML><html>Sign in', '{"error":"test"}', '[]', '{"results":{}}']) {
    assert.throws(()=>parseMinerUPayload(strToU8(raw),'mineru-local'))
  }
  assert.equal(parseMinerUPayload(strToU8('[1] An example reference.'),'markdown').doc.blocks.length,1)
})

test('the atomic desktop frame keeps unicode and image data distinct', async () => {
  const {encodeParsedFrame} = await import('../src/parsedFrame.ts')
  const doc = parseMinerUPayload(strToU8('# 中文标题\n\n正文'),'markdown').doc
  const frame = encodeParsedFrame('id-你好', doc, [
    { name:'paper.png',mime:'image/png',bytes:new Uint8Array([0,128,255]) },
    { name:'paper.jpg',mime:'image/jpeg',bytes:new Uint8Array([1,0]) },
  ],false)
  const n=new DataView(frame.buffer).getUint32(0,true)
  const header=JSON.parse(new TextDecoder().decode(frame.slice(4,4+n)))
  assert.equal(header.blobId,'id-你好')
  assert.deepEqual(header.doc,doc)
  assert.equal(header.replace,false)
  assert.deepEqual(header.images.map(i=>i.length),[3,2])
  assert.deepEqual([...frame.slice(4+n)],[0,128,255,1,0])
})
