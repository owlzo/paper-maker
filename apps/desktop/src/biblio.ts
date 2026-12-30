import type { Entry, WorkType } from './types'
import { category, cleanDoi, getArxiv, unique } from './catalog.ts'

const risTypes: Record<WorkType, string> = {
  'article-journal': 'JOUR', 'paper-conference': 'CPAPER', article: 'UNPB', book: 'BOOK',
  chapter: 'CHAP', thesis: 'THES', report: 'RPRT', webpage: 'ELEC', dataset: 'DATA', document: 'GEN',
}
const types = new Map(Object.entries(risTypes).map(([k,v]) => [v, k as WorkType]))
for (const [key,value] of Object.entries({
  'JOURNAL ARTICLE':'article-journal', JFULL:'article-journal', EJOUR:'article-journal',
  'CONFERENCE PAPER':'paper-conference', 'CONFERENCE PROCEEDINGS':'paper-conference', CONF:'paper-conference',
  'BOOK SECTION':'chapter', THESIS:'thesis', REPORT:'report', 'WEB PAGE':'webpage', 'DATASET':'dataset',
})) types.set(key, value as WorkType)


// RIS and PubMed share the tag-dash syntax. EndNote Tagged uses % prefixes.
// Keep tags distinct until a record is complete, especially PubMed FAU vs AU.
export function parseBibliography(text: string, project: string): Entry[] {
  const records: Entry[] = []
  const fields = new Map<string, string[]>()
  let current = ''
  let afterBlank = false
  const modified = Date.now()

  function values(...tags: string[]): string[] {
    for (const tag of tags) {
      const found = fields.get(tag)?.filter(Boolean)
      if (found?.length) return found
    }
    return []
  }

  function finish() {
    const title = values('TI', 'T1', '%T', 'BT')[0]
    if (title) {
      const authors = [...values('FAU', 'AU', 'A1', '%A'), ...values('CN')]
      const dates = values('PY', 'DP', '%D', 'Y1', 'DA', 'DEP', '%8')
      // Interpret secondary titles as journals only when the record type allows it.
      const journalRecord = /^(JOUR|JFULL|EJOUR)$/i.test(values('TY')[0] ?? '')
      const fullTitle = values('JT', '%J', 'JF')[0] || (journalRecord ? values('T2')[0] : undefined)
      const journalAbbr = values('TA', 'J2', 'JA')[0] || (fullTitle ? values('JO')[0] : undefined)
      const journal = fullTitle || values('JO')[0] || journalAbbr
      const start = values('SP')[0]
      const end = values('EP')[0]
      const pageRange = values('PG', '%P')[0] || (start && end && end !== start ? start + '-' + end : start)
      // PubMed IS is the ISSN. AID and LID can contain multiple identifiers, including PIIs.
      const pubmed = fields.has('PMID') || (!fields.has('TY') && (fields.has('JT') || fields.has('TA')))
      const rawType = values('TY', '%0')[0]?.toUpperCase() || ''
      const workType = types.get(rawType) || (pubmed || journal ? 'article-journal' : undefined)
      const doi = ['DO', '%R', 'AID', 'LID', 'M3', 'UR', '%U'].flatMap(tag => values(tag))
        .map(cleanDoi).find(value => /^10\.\d{4,9}\/\S+$/.test(value))
      const source = values('UR','%U').find(v => /^https?:\/\//i.test(v))
      const accession = [...values('AN'), ...values('ID'), ...values('N1'), ...values('%M')].join(' ')
      const pmid = values('PMID')[0]?.match(/^\d+$/)?.[0] || accession.match(/PMID[:\s]+(\d+)/i)?.[1]
        || source?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/)?.[1]
      const arxiv = getArxiv(accession) || getArxiv(source) || getArxiv(doi)
      const conference = workType === 'paper-conference' ? values('T2','%B','C1')[0] : undefined
      const bookTitle = workType === 'paper-conference' ? values('C3','BT')[0] :
        workType === 'chapter' ? values('T2','BT','%B')[0] : undefined
      records.push({
        id: crypto.randomUUID(),
        name: title,
        title,
        author: authors.join('; '),
        year: dates.join(' ').match(/(?:^|\D)(\d{4})/)?.[1] ?? '',
        summary: values('AB', 'N2', '%X').join('\n'),
        journal,
        journalAbbr,
        volume: values('VI', 'VL', '%V')[0],
        issue: pubmed ? values('IP')[0] : values('IS', '%N')[0],
        pageRange,
        doi, pmid, arxiv, source, workType, conference, bookTitle,
        publisher: values('PB','%I')[0],
        isbn: values('SN','%@').find(v => /^(?:\d{9}[\dX]|\d{13})$/i.test(v.replace(/[-\s]/g,''))),
        tags: unique([...values('KW','%K','OT'), ...values('MH')]),
        kind: 'record',
        project,
        size: 0,
        modified,
        star: false,
        unread: true,
      })
    }
    fields.clear()
    current = ''
  }

  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    if (!raw.trim()) {
      afterBlank = true
      continue
    }
    // An indented continuation may itself contain a dash, e.g. "DNA - ...".
    const match = /^\s{0,3}(?:([A-Z][A-Z0-9]{1,3})[ \t]*-|(%\S)(?=\s|$))[ \t]*(.*)$/.exec(raw)
    if (match) {
      const tag = match[1] || match[2]
      if (tag === 'ER' || tag === 'TY' || tag === 'PMID' || tag === '%0'
          || (afterBlank && tag.startsWith('%') && fields.has('%T') && (tag === '%A' || tag === '%T'))) {
        finish()
      }
      if (tag !== 'ER') {
        current = tag
        const list = fields.get(tag) ?? []
        list.push(match[3].trim())
        fields.set(tag, list)
      }
    } else if (current) {
      const list = fields.get(current)!
      const n = list.length - 1
      list[n] += (list[n] ? (afterBlank ? '\n' : ' ') : '') + raw.trim()
    }
    afterBlank = false
  }
  finish()
  return records
}

export function toRis(items: Entry[]): string {
  const lines: string[] = []
  // Keep user-provided line breaks from introducing spurious RIS tags.
  function add(tag: string, value = '') {
    const clean = value.replace(/[\r\n]+/g, ' ').trim()
    if (clean) lines.push(tag + '  - ' + clean)
  }
  for (const item of items) {
    const type = category(item)
    add('TY', risTypes[type])
    add('TI', item.title || item.name)
    for (const author of item.author.split(/[;；]/)) add('AU', author)
    add('PY', item.year)
    add('T2', type === 'paper-conference' ? item.conference : type === 'chapter' ? item.bookTitle : item.journal)
    if (type === 'paper-conference') add('C3', item.bookTitle)
    add('SN', item.isbn)
    add('PB', item.publisher || (item.arxiv && type === 'article' ? 'arXiv' : ''))
    add('UR', item.source || (item.arxiv ? 'https://arxiv.org/abs/' + item.arxiv : ''))
    if (item.pmid) add('AN', 'PMID: ' + item.pmid)
    if (item.arxiv) add('AN', 'arXiv:' + item.arxiv)
    for (const tag of item.tags || []) add('KW', tag)
    add('J2', item.journalAbbr)
    add('VL', item.volume)
    add('IS', item.issue)
    const range = item.pageRange?.match(/^(\w+)\s*[-–—]\s*(\w+)$/)
    add('SP', range?.[1] || item.pageRange)
    add('EP', range?.[2])
    add('DO', item.doi)
    for (const line of item.summary.split(/\r\n?|\n/)) add('AB', line)
    lines.push('ER  -', '')
  }
  return lines.join('\r\n')
}
