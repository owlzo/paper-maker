import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBibliography, toRis } from '../src/biblio.ts'

test('NBIB preserves full author names, multiline fields and separate records', () => {
  const entries=parseBibliography(`PMID- 123
TI  - Trees
      in cities
FAU - Lin, An
AU  - Lin A
FAU - Xu, Yi
DP  - 2024 Dec 25
AB  - One
      more line

PMID- 456
TI  - Night
AU  - Shen Z`, '研究')
  assert.equal(entries.length,2)
  assert.equal(entries[0].author,'Lin, An; Xu, Yi')
  assert.equal(entries[0].title,'Trees in cities')
  assert.equal(entries[0].summary,'One more line')
  assert.equal(entries[0].year,'2024')
  assert.notEqual(entries[0].id,entries[1].id)
})

test('EndNote Tagged to RIS round trip preserves the fields supported by the demo', () => {
  const entries=parseBibliography('\uFEFF%0 Journal Article\r\n%A Li, A\r\n%A Liu, B\r\n%T 城市树冠\r\n%D 2023\r\n%X 中文摘要\r\n\r\n%0 Book\r\n%T 外业记录', '研究')
  const fields = ({title,author,summary,year})=>({title,author,summary,year})
  assert.equal(entries.length,2)
  assert.deepEqual(parseBibliography(toRis(entries),'研究').map(fields),entries.map(fields))
})
test('skips records without titles and keeps RIS delimiters inside fields inert', () => {
  assert.equal(parseBibliography('TY  - JOUR\nAU  - Xu\nER  -','研究').length,0)
  const items=parseBibliography('TY  - JOUR\nT1  - One\nER  -','研究')
  items[0].title='One\nER  -\nTY  - BOOK\nTI  - Two'
  assert.equal(parseBibliography(toRis(items),'研究').length,1)
})

test('journal fields survive NBIB, EndNote Tagged and RIS imports and a RIS round trip', () => {
  const records = parseBibliography(`PMID- 1234
TI  - Neural pathways
JT  - Journal of Examples
TA  - J Examples
VI  - 18
IP  - 4
IS  - 0123-4567 (Print)
PG  - 213-225
AID - S0000-1234 [pii]
AID - 10.1234/Example.1 [doi]

%0 Journal Article
%T 神经网络
%J 示例期刊
%V 8
%N 12
%P 3-9
%R https://doi.org/10.1234/demo

TY  - JOUR
TI  - Short study
T2  - Example Biology
JA  - Ex Biol
VL  - 2
IS  - 7
SP  - S12
EP  - S16
DO  - doi: 10.1234/short
ER  -`, '研究')
  const fields = ({journal, journalAbbr, volume, issue, pageRange, doi}) =>
    [journal, journalAbbr, volume, issue, pageRange, doi]
  const expected = [
    ['Journal of Examples', 'J Examples', '18', '4', '213-225', '10.1234/Example.1'],
    ['示例期刊', undefined, '8', '12', '3-9', '10.1234/demo'],
    ['Example Biology', 'Ex Biol', '2', '7', 'S12-S16', '10.1234/short'],
  ]
  assert.deepEqual(records.map(fields), expected)
  const ris = toRis(records)
  assert.equal(ris.match(/^TY  - JOUR/gm).length, 3)
  assert.match(ris, /SP  - S12\r\nEP  - S16/)
  assert.deepEqual(parseBibliography(ris, '研究').map(fields), expected)
})

test('does not use a PubMed ISSN as the issue, a pii as a DOI or a book as a journal', () => {
  const [article, chapter] = parseBibliography(`PMID- 123
TI  - First item
TA  - eJournal
IS  - 1234-5678
AID - ABC-12 [pii]
LID - 10.1234/test [doi]
PG  - e123

TY  - CHAP
TI  - Chapter title
T2  - Book title
ER  -`, '研究')
  assert.equal(article.journal, 'eJournal')
  assert.equal(article.issue, undefined)
  assert.equal(article.doi, '10.1234/test')
  assert.equal(article.pageRange, 'e123')
  assert.equal(chapter.journal, undefined)
})
