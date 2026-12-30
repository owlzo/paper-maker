import { category, cleanDoi, getArxiv, newWork, tagsFrom } from './catalog.ts'
import { workTypes, type Entry, type WorkType } from './types.ts'
import type { Source } from './citations'
import type { CSLName } from '@citation-js/core'

export type Row = Record<string, unknown>
export const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
export const array = (value: unknown): unknown[] => Array.isArray(value) ? value : []
export function str(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}
export function yearOf(value: unknown) { return str(value).match(/\b(\d{4})(?!\d)/)?.[1] || '' }
export function sourceUrl(value: unknown) {
  const url = str(value)
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : undefined
}

export function parseNames(names: unknown): CSLName[] {
  return array(names).map(value => {
    const part = row(value)
    if (str(part.literal) || str(part.name)) return { literal: str(part.literal) || str(part.name) }
    const name: CSLName = {}
    for (const key of ['family','given','suffix','dropping-particle','non-dropping-particle'] as const) {
      if (str(part[key])) name[key] = str(part[key])
    }
    if (!name.family && str(part.lastName)) name.family = str(part.lastName)
    if (!name.given && str(part.firstName)) name.given = str(part.firstName)
    return name
  }).filter(name => name.literal || name.given || name.family)
}
export function namesText(names: CSLName[]) {
  return names.map(n => n.literal || [[n['non-dropping-particle'], n.family].filter(Boolean).join(' '),
    [n.given,n['dropping-particle']].filter(Boolean).join(' '), n.suffix].filter(Boolean).join(', ')).join('; ')
}
export function nameFields(names: unknown) {
  const parsed = parseNames(names)
  return { author: namesText(parsed), authorData: parsed.length ? JSON.stringify(parsed) : undefined }
}
export function structuredAuthors(item: Pick<Source, 'authorData'|'author'>) {
  if (item.authorData) {
    try {
      const names = parseNames(JSON.parse(item.authorData))
      if (names.length && namesText(names) === item.author) return names
    } catch { /* An edited or pasted snapshot can always fall back to plain authors. */ }
  }
  return (item.author || '').split(/\s*(?:;|；|、|&|\band\b)\s*/i)
    .map(name => name.trim()).filter(name => name && name !== '—').map((name): CSLName => {
      const comma = name.indexOf(',')
      if (comma > 0) return { family: name.slice(0, comma).trim(), given: name.slice(comma + 1).trim() }
      const space = name.lastIndexOf(' ')
      if (space < 0 || /\p{Script=Han}|et al\.?$|(?:team|group|consortium)$/iu.test(name)) return { literal: name }
      return { given: name.slice(0, space), family: name.slice(space + 1) }
    })
}

export function asCsl(source: Source, id: string) {
  const author = structuredAuthors(source)
  const year = source.year?.match(/^\d{4}\b/)?.[0]
  const arxiv = getArxiv(source.arxiv || source.id.match(/^arxiv-(.+)$/i)?.[1])
  const journal = source.journal?.trim() || source.journalAbbr?.trim()
  const doi = cleanDoi(source.doi)
  const type = category(source)
  const container = type === 'paper-conference' || type === 'chapter' ? source.bookTitle || source.conference : journal
  return {
    id, type: type === 'document' && !source.workType ? (journal ? 'article-journal' : 'article') : type,
    title: source.title?.trim() || '未命名文献',
    ...(author.length && { author }),
    ...(year && { issued: { 'date-parts': [[Number(year)]] } }),
    ...(doi && { DOI: doi }),
    ...(source.pmid && { PMID: source.pmid }),
    ...(source.isbn && { ISBN: source.isbn }),
    ...(container && { 'container-title': container }),
    ...(source.journalAbbr && { 'container-title-short': source.journalAbbr, journalAbbreviation: source.journalAbbr }),
    ...(source.conference && { 'event-title': source.conference, event: source.conference }),
    ...(source.volume && { volume: source.volume }),
    ...(source.issue && { issue: source.issue }),
    ...(source.pageRange && { page: source.pageRange }),
    ...(source.publisher && { publisher: source.publisher }),
    ...(sourceUrl(source.source) && { URL: source.source }),
    ...(!container && arxiv && { publisher: 'arXiv', number: arxiv, URL: 'https://arxiv.org/abs/' + arxiv }),
  }
}

export function fromCsl(data: Row, project: string): Entry | undefined {
  const title = str(data.title)
  const type = str(data.type)
  if (!title || !type) return
  const issued = row(data.issued)
  const date = array(array(issued['date-parts'])[0])[0] || issued.literal || issued.raw || data.year
  const source = sourceUrl(data.URL)
  const doi = cleanDoi(str(data.DOI))
  const arxiv = getArxiv(source) || getArxiv(doi) || getArxiv(str(data.arxiv))
    || (str(data.publisher).toLowerCase() === 'arxiv' ? getArxiv(str(data.number)) : undefined)
  const workType = arxiv && ['document','manuscript'].includes(type) ? 'article' :
    Object.hasOwn(workTypes,type) ? type as WorkType : 'document'
  const container = str(data['container-title'])
  const label = str(data['citation-key']) || str(data.id)
  const zotero = label.match(/^(?:https?:\/\/(?:www\.)?zotero\.org\/users\/(?:local\/)?\w+\/items\/|zotero:\/\/select\/library\/items\/)([A-Z0-9]{8})$/)?.[1]
  return {
    ...newWork(project, title, workType), ...nameFields(data.author),
    year: yearOf(date), source, doi, arxiv,
    citekey: /^[\p{L}\p{N}_:./+\-]+$/u.test(label) && !label.includes('://') ? label : undefined,
    zoteroKeys: zotero ? [zotero] : [],
    pmid: str(data.PMID), isbn: str(data.ISBN), summary: str(data.abstract),
    tags: Array.isArray(data.keyword) ? data.keyword.map(str).filter(Boolean) : tagsFrom(str(data.keyword)),
    journal: workType === 'article-journal' ? container : undefined,
    journalAbbr: str(data['container-title-short']) || str(data.journalAbbreviation),
    conference: str(data['event-title']) || str(data.event),
    bookTitle: ['paper-conference','chapter'].includes(workType) ? container : undefined,
    publisher: str(data.publisher), volume: str(data.volume), issue: str(data.issue), pageRange: str(data.page),
  }
}

export function exportCsl(items: Entry[]) {
  const used = new Set<string>()
  return items.map(item => {
    const key = item.citekey?.trim() || item.id
    let id = key
    for (let n = 2; used.has(id); n++) id = key + '-' + n
    used.add(id)
    const data = asCsl(item, id)
    return { ...data, ...(item.citekey && { 'citation-key': id }),
      ...(item.summary && { abstract: item.summary }), ...(item.tags?.length && { keyword: item.tags.join(', ') }) }
  })
}
