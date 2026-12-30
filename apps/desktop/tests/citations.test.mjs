import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hooks } from './raw.mjs'
import { test } from 'node:test'

const { formatCitations, styleIds, styles, savedStyle } = await import('../src/citations.ts')
hooks.deregister()

const data = JSON.parse(readFileSync(new URL('../../../output/compatibility/references.json', import.meta.url), 'utf8'))
const papers = data.map(item => ({
  id: item.id, title: item.title, year: String(item.issued['date-parts'][0][0]), arxiv: item.number,
  author: item.author.map(name => name.literal || (name.given + ' ' + name.family)).join('; '),
}))

test('IEEE and APA 7 format the same six preprints and preserve the source links', () => {
  const ieee = formatCitations(papers, 'ieee')
  const apa = formatCitations(papers, 'apa')
  assert.deepEqual(ieee.map(w => w.label), ['[1]', '[2]', '[3]', '[4]', '[5]', '[6]'])
  assert.match(ieee[0].entry, /^\[1\] A\. Vaswani et al\., “Attention Is All You Need,” 2017/)
  assert.deepEqual(apa.map(w => w.id), [5, 1, 3, 4, 2, 0].map(i => papers[i].id))
  assert.equal(apa[0].label, '(DeepSeek-AI, 2025)')
  assert.equal(apa.at(-1).label, '(Vaswani et al., 2017)')
  assert.ok(apa.at(-1).parts.some(p => p.italic && p.text.includes('Attention Is All You Need')))
  assert.match(apa.at(-1).entry, /Kaiser, Ł\., & Polosukhin, I\./)
  for (const work of ieee.concat(apa)) {
    assert.ok(work.entry.includes('https://arxiv.org/abs/' + work.arxiv))
    assert.ok(!work.entry.includes('arXiv: arXiv:'))
  }
  assert.strictEqual(formatCitations(structuredClone(papers), 'ieee'), ieee)
})

test('numbers follow the first occurrence after reordering or removing a work', () => {
  const refs = formatCitations([papers[5], papers[0]], 'ieee')
  assert.equal(refs[0].id, papers[5].id)
  assert.equal(refs[1].label, '[2]')
  assert.equal(formatCitations([papers[0]], 'ieee')[0].label, '[1]')
  assert.deepEqual(formatCitations([], 'ieee'), [])
})

test('APA disambiguates a repeated author-year pair and clears stale suffixes after deletion', () => {
  const one = { id: 'a', author: 'Brown, William', year: '2020', title: 'Wind' }
  const two = { ...one, id: 'b', title: 'Clouds' }
  const refs = formatCitations([one, two], 'apa')
  assert.deepEqual(refs.map(w => [w.id, w.label]), [['b', '(Brown, 2020a)'], ['a', '(Brown, 2020b)']])
  assert.equal(formatCitations([one], 'apa')[0].label, '(Brown, 2020)')
  const corrected = { ...one, author: '张三', year: '—' }
  assert.equal(formatCitations([corrected], 'apa')[0].label, '(张三, n.d.)')
})

test('missing metadata keeps the title, a legacy arxiv id keeps its source, and plain text remains inert', () => {
  const work = { id: 'arxiv-1706.03762', author: '—', year: '', title: 'Tree & River' }
  const [record] = formatCitations([work], 'apa')
  assert.match(record.label, /Tree & River, n\.d\./)
  assert.ok(record.entry.includes('https://arxiv.org/abs/1706.03762'))
  assert.ok(!record.entry.includes('class="csl-entry"'))
})

test('the offline catalogue uses the upstream independent style for each dependent journal', () => {
  assert.equal(styleIds.length, 25)
  assert.equal(styleIds.filter(id => styles[id].group !== '常用标准').length, 21)
  assert.equal(savedStyle('numbers'), 'ieee')
  assert.equal(savedStyle('unknown'), 'ieee')
  assert.equal(savedStyle('constructor'), 'ieee')
  for (const id of styleIds) {
    const { xml } = styles[id]
    assert.equal(savedStyle(id), id)
    const parent = xml.match(/<id>https?:\/\/www\.zotero\.org\/styles\/([^<]+)<\/id>/)?.[1]
    assert.ok(parent, id)
    if (parent === id || id.startsWith('gb-')) continue
    const dependent = readFileSync(new URL('../src/csl/dependent/' + id + '.csl', import.meta.url), 'utf8')
    assert.ok(dependent.includes('/styles/' + parent + '" rel="independent-parent"'), id)
  }
})

test('all bundled journals format the six preprints without altering data or leaking formatting marks', () => {
  const before = structuredClone(papers)
  for (const id of styleIds) {
    const refs = formatCitations(papers,id)
    assert.equal(refs.length, 6, id)
    assert.deepEqual(new Set(refs.map(r=>r.id)),new Set(papers.map(p=>p.id)), id)
    for (const ref of refs) {
      assert.ok(ref.label && ref.entry, id)
      assert.doesNotMatch(ref.label+ref.entry,/[\u0002-\u0007]|undefined|CSL STYLE ERROR/, id)
      assert.equal(ref.inline.map(p=>p.text).join(''),ref.label)
      if (styles[id].example.includes('上标')) assert.ok(ref.inline.some(p=>p.superscript), id)
      if (styles[id].example === '作者年份') assert.match(ref.label, /\d{4}/, id)
    }
  }
  assert.deepEqual(papers,before)
  const science = formatCitations(papers,'science')[0]
  assert.equal(science.label,'(1)')
  assert.ok(science.inline.some(p=>p.italic && p.text==='1'))
  const nature = formatCitations(papers,'nature')[0]
  assert.equal(nature.label, '1')
  assert.ok(nature.inline[0].superscript)
  assert.equal(formatCitations(papers,'ieee')[0].label,'[1]')
  const acm = formatCitations(papers,'journal-of-the-acm')
  assert.equal(acm[0].id,'deepseek2025r1')
  assert.equal(acm.at(-1).label,'[6]')
})

test('journal fields retain volume, issue, pages, DOI, abbreviated title and CSL emphasis', () => {
  const record = {
    id:'article', title:'Test article', author:'Carol Lee', year:'2024',
    journal:'Test Journal', journalAbbr:'Test J', volume:'30', issue:'6', pageRange:'22-40', doi:'10.1234/test',
  }
  const nat = formatCitations([record], 'nature')[0]
  assert.match(nat.entry,/Test J 30, 22–40 \(2024\)/)
  assert.ok(nat.parts.some(p=>p.bold && p.text==='30'))
  const apa = formatCitations([record], 'apa')[0]
  assert.match(apa.entry,/Test Journal, 30\(6\), 22–40\. https:\/\/doi.org\/10.1234\/test/)
  for (const id of ['gb-2015','gb-2025']) {
    const [ref] = formatCitations([record],id)
    assert.equal(ref.label,'[1]')
    assert.match(ref.entry,/Test Journal/)
    assert.match(ref.entry,/\[J\/OL\]/)
  }
})
