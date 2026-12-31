import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { hooks } from './raw.mjs'
const { blankDraft, exampleDraft, source, paperTex, layouts, templateIds, savedTemplate } = await import('../src/paper.ts')
const { formatCitations, styleIds } = await import('../src/citations.ts')
hooks.deregister()

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const header = read('../src-tauri/src/templates/ieee.tex')
const cjk = read('../src-tauri/src/templates/cjk.tex')
const works = JSON.parse(read('../../../output/pdf/AI%20论文/papers.json'))
const library = new Map(works.map(item => [item.id, item]))

test('sample uses six existing arXiv files, reuses a citation, and exports the current draft', () => {
  const draft = exampleDraft(library)
  const tex = paperTex(draft, works.map(source), [])
  assert.ok(tex.startsWith(header))
  assert.doesNotMatch(tex, /\p{Script=Han}|xeCJK/u)
  const bilingual = paperTex({ ...draft, title: '标题 Title' }, works.map(source), [])
  assert.ok(bilingual.startsWith(header + cjk))
  assert.ok(tex.includes('\\documentclass[conference]{IEEEtran}'))
  assert.equal(tex.match(/@misc\{/g).length, 6)
  assert.equal(tex.match(/\\cite\{pm1\}/g).length, 2)
  assert.equal(tex.match(/\\section\{/g).length, 4)
  assert.ok(tex.includes('Kaiser, {\\L}ukasz'))
  assert.ok(tex.includes('Yih, Wen-tau'))
  assert.ok(tex.includes('author = {{DeepSeek-AI}}'))
  for (const work of works) assert.ok(tex.includes(work.source))
  assert.ok(tex.includes('\\bibliographystyle{IEEEtran}'))
  draft.title = 'Changed title'
  draft.front.authors = 'Ada & Bob'
  draft.style = 'apa'
  const edited = paperTex(draft, works.map(source), [])
  assert.ok(edited.includes('\\title{Changed title}'))
  assert.ok(edited.includes('\\IEEEauthorblockN{Ada \\& Bob}'))
  assert.ok(edited.includes('\\cite{pm1}'))
  assert.throws(() => paperTex(draft, [], []), /题录/)
  assert.throws(() => exampleDraft(new Map()), /六篇/)
})

test('plain English manuscript omits unneeded packages, empty fields and bibliography', () => {
  const draft = blankDraft()
  draft.template = 'ieee'
  draft.doc.content = [{ type: 'paragraph', content: [{ type: 'text', text: 'Test 50%', marks: [{type: 'bold'}] }] }]
  const tex = paperTex(draft, [], [])
  assert.ok(tex.includes('\\textbf{Test 50\\%}'))
  assert.doesNotMatch(tex, /xeCJK|bibliography|filecontents|\\begin\{abstract\}/)
})

test('journal articles and preprints keep their distinct metadata in one manuscript', () => {
  const article = source({
    id: 'journal-test', title: 'A journal article', author: 'Demo, Alex', year: '2026',
    journal: 'Test & Demo', journalAbbr: 'Test Demo', volume: '22', issue: '5',
    pageRange: '11–15', doi: '10.1234/sample_a', arxiv: '1234.56789',
  })
  assert.equal(article.journalAbbr, 'Test Demo')
  assert.equal(article.arxiv, '1234.56789')
  const draft = blankDraft()
  draft.template = 'ieee'
  draft.doc.content[0].content = [
    { type: 'citation', attrs: article },
    { type: 'citation', attrs: source(works[0]) },
  ]
  const tex = paperTex(draft, [article, source(works[0])], [])
  for (const field of [
    '@article{pm1,', 'journal = {Test \\& Demo}', 'volume = {22}', 'number = {5}',
    'pages = {11--15}', 'doi = {10.1234/sample\\_a}', 'note = {doi: 10.1234/sample\\_a}',
    '@misc{pm2,', works[0].source,
  ]) assert.ok(tex.includes(field), field)
  assert.ok(!tex.includes(article.arxiv))
  const abbrev = { ...article, journal: '', doi: '', issue: '' }
  const abbreviated = paperTex(draft, [abbrev, source(works[0])], [])
  assert.ok(abbreviated.includes('journal = {Test Demo}'))
  assert.doesNotMatch(abbreviated, /note = |doi = |number = /)
})

test('body, author fields, headings, and bibliography entries contribute only escaped text', () => {
  const draft = exampleDraft(library)
  const text = 'A_$%#&^~<x>{test} \\input{sample}\n\\end{filecontents*}'
  draft.front.authors = draft.front.affiliation = draft.front.keywords = draft.front.abstract = draft.title = text
  draft.doc.content[0].content[0].text = text
  const tex = paperTex(draft, works.map(w => ({
    ...source(w), title: text, author: text, journal: text, volume: text, issue: text, pageRange: text, doi: text,
  })), [])
  assert.ok(!tex.includes('\\input'))
  assert.ok(tex.includes('\\textbackslash{}input\\{sample\\}'))
  assert.equal(tex.match(/\\end\{filecontents\*\}/g).length, 1)
  assert.equal(tex.match(/\\end\{document\}/g).length, 1)
})

test('saved templates round-trip, including the original IEEE id, with a safe fallback', () => {
  for (const key of templateIds) assert.equal(savedTemplate(key), key)
  for (const key of ['missing', '__proto__', 'constructor', null, {}, undefined]) {
    assert.equal(savedTemplate(key), 'plain')
  }
})

test('publisher templates pair the class with the matching front matter and bibliography', () => {
  const draft = exampleDraft(library)
  const original = JSON.stringify(draft)
  const sources = works.map(source)
  const cases = {
    'ieee': ['[conference]{IEEEtran}', '\\IEEEauthorblockA{Machine Learning Reading Group}', 'IEEEtran'],
    'ieee-journal': ['[journal]{IEEEtran}', '\\thanks{Machine Learning Reading Group}', 'IEEEtran'],
    'elsevier': ['[preprint,12pt,nopreprintline]{elsarticle}', '\\address{Machine Learning Reading Group}', 'elsarticle-num'],
    'elsevier-5p': ['[final,5p,times,twocolumn,nopreprintline]{elsarticle}', '\\begin{frontmatter}', 'elsarticle-num'],
    'lncs': ['{llncs}', '\\institute{Machine Learning Reading Group}', 'splncs04'],
    'acm': ['[sigconf,nonacm]{acmart}', '\\institution{Machine Learning Reading Group}', 'ACM-Reference-Format'],
  }
  assert.equal(templateIds.length, Object.keys(cases).length + 2)
  for (const [template, [cls, marker, bst]] of Object.entries(cases)) {
    const tex = paperTex({ ...draft, template }, sources, [])
    assert.ok(tex.startsWith(layouts[template].header))
    for (const text of ['\\documentclass' + cls, marker, '\\bibliographystyle{' + bst + '}',
      draft.title, draft.front.abstract, 'diffusion models', 'Tracing Claims to Evidence']) assert.ok(tex.includes(text), text)
    assert.equal(tex.match(/@misc\{/g).length, 6)
    assert.equal(tex.match(/\\cite\{pm1\}/g).length, 2)
    if (template.startsWith('elsevier')) {
      assert.match(tex, /\\begin\{frontmatter\}[\s\S]*\\title[\s\S]*\\sep [\s\S]*\\end\{frontmatter\}/)
      assert.ok(!tex.includes('\\maketitle'))
    }
    if (template === 'acm') assert.ok(tex.indexOf('\\keywords{') < tex.indexOf('\\maketitle'))
  }
  assert.equal(JSON.stringify(draft), original)
})

test('generic typesetting follows every CSL style including inline formatting and sorted references', () => {
  const draft = exampleDraft(library)
  const sources = works.map(source)
  for (const style of styleIds) {
    const refs = formatCitations(sources, style)
    for (const template of ['plain', 'review']) {
      const tex = paperTex({ ...draft, style, template }, sources, refs)
      assert.doesNotMatch(tex, /\\bibliography|\\cite\{|\\begin\{filecontents/)
      assert.equal(tex.match(/\\pmreference\{/g).length, 6)
      if (style === 'nature') assert.equal(tex.match(/\\textsuperscript\{1\}/g).length, 2)
      if (style === 'apa') {
        assert.ok(tex.includes('(Vaswani et al., 2017)'))
        const refs = tex.slice(tex.indexOf('\\section*{References}'))
        assert.ok(refs.indexOf('DeepSeek-AI') < refs.indexOf('Vaswani'))
      }
    }
  }
})

test('editor heading levels map to distinct LaTeX sectioning commands and stay unnumbered in plain layouts', () => {
  const draft = blankDraft()
  draft.doc.content = [1, 2, 3, 4, 5, 6].map(level => ({
    type: 'heading', attrs: { level }, content: [{ type: 'text', text: 'L' + level }],
  }))
  const tex = paperTex({ ...draft, template: 'ieee' }, [], [])
  for (const command of ['\section{L1}', '\section{L2}', '\subsection{L3}', '\subsubsection{L4}',
    '\paragraph{L5}', '\subparagraph{L6}']) assert.ok(tex.includes(command), command)
  const plain = paperTex({ ...draft, template: 'plain' }, [], [])
  for (const command of ['\section*{L1}', '\section*{L2}', '\subsection*{L3}', '\subsubsection*{L4}',
    '\paragraph*{L5}', '\subparagraph*{L6}']) assert.ok(plain.includes(command), command)
  // Missing or out-of-range levels fall back to the historical section level.
  const legacy = paperTex({ ...draft, template: 'ieee', doc: { type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'Old' }] }] } }, [], [])
  assert.ok(legacy.includes('\section{Old}'))
  const clamped = paperTex({ ...draft, template: 'ieee', doc: { type: 'doc', content: [
    { type: 'heading', attrs: { level: 99 }, content: [{ type: 'text', text: 'Deep' }] },
  ] } }, [], [])
  assert.ok(clamped.includes('\subparagraph{Deep}'))
})

test('saved layout overrides emit a bounded LaTeX spacing preamble', () => {
  const draft = blankDraft()
  draft.template = 'ieee'
  draft.layout = { 'body.lineHeight': 1.75, 'body.firstLineIndent': 21, 'body.paragraphSpacing': 3, 'body.fontSize': 14 }
  const tex = paperTex(draft, [], [])
  const start = tex.indexOf('\linespread{1.75}')
  assert.ok(start > 0, 'linespread emitted')
  assert.ok(tex.includes(String.raw`\setlength{\parindent}{21.00pt}`))
  assert.ok(tex.includes(String.raw`\setlength{\parskip}{3.00pt}`))
  // Must come before \begin{document} and never include non-whitelisted fields.
  assert.ok(start < tex.indexOf(String.raw`\begin{document}`))
  assert.ok(!tex.includes('fontsize'))
  assert.ok(!tex.includes('14pt'))
  // Invalid values are ignored instead of reaching TeX.
  const bad = paperTex({ ...draft, layout: { 'body.lineHeight': '\\input{x}' } }, [], [])
  assert.ok(!bad.includes(String.raw`\input`))
  assert.ok(!bad.includes(String.raw`\linespread`))
})
