import { workTypes, type Attachment, type Entry, type WorkType } from './types.ts'

export function unique(values: string[]): string[] {
  return [...new Set(values.map(s => s.trim()).filter(Boolean))]
}
export function tagsFrom(text: string) {
  return unique(text.split(/[,，;；\n]/))
}
export function foldersOf(item: Entry) {
  return unique([item.project, ...item.collections || []].filter(s => s && s !== '未分类'))
}
export function inFolder(item: Entry, folder: string) {
  const list = foldersOf(item)
  return folder === '未分类' ? list.length === 0 : list.includes(folder)
}
export function place(item: Entry, folders: string[]): Entry {
  const collections = unique(folders).filter(s => s !== '未分类')
  return { ...item, project: collections[0] || '未分类', collections: collections.slice(1) }
}
export function category(item: Pick<Entry, 'workType'|'journal'|'journalAbbr'|'arxiv'> & Partial<Pick<Entry, 'kind'>>) {
  if (item.workType && Object.hasOwn(workTypes, item.workType)) return item.workType
  return item.journal || item.journalAbbr ? 'article-journal' : item.arxiv ? 'article' : item.kind === 'csv' ? 'dataset' : 'document'
}
export function newWork(project: string, title = '', workType?: WorkType): Entry {
  return { id: crypto.randomUUID(), title, name: title, author: '', year: '', summary: '',
    kind: 'record', project, size: 0, modified: Date.now(), star: false, unread: true, workType }
}

export function filesOf(item: Entry): Attachment[] {
  if (item.kind === 'record') return []
  return [{ name: item.name, size: item.size, blobId: item.blobId || item.id,
    kind: item.kind, digest: item.digest }, ...item.attachments || []]
}
export function setFiles(item: Entry, files: Attachment[]): Entry {
  const [first, ...others] = files
  if (!first) return item
  return { ...item, ...first, digest: first.digest, attachments: others }
}
export function fileTab(item: Entry, file: Attachment) {
  return file.blobId === (item.blobId || item.id) ? item.id : 'file:' + file.blobId
}
export async function sha256(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n=>n.toString(16).padStart(2,'0')).join('')
}
export function fileProblem(bytes: ArrayBuffer, kind: Attachment['kind']) {
  if (bytes.byteLength > 100 * 1024 * 1024) return '单个附件最大 100 MB'
  if (!bytes.byteLength || (kind === 'pdf' && !new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-'))) return '文件为空或格式不正确'
  return ''
}

export const metaFields = {
  title: '题名', author: '作者', year: '年份', workType: '文献类型', journal: '期刊名', journalAbbr: '刊名缩写',
  bookTitle: '会议录或书名', conference: '会议名称', publisher: '出版者', volume: '卷', issue: '期',
  pageRange: '页码', doi: 'DOI', pmid: 'PMID', arxiv: 'arXiv', isbn: 'ISBN', citekey: '引用键', source: '网址', summary: '摘要',
}
export type MetaField = keyof typeof metaFields
export const metaKeys = Object.keys(metaFields) as MetaField[]

// Import never overwrites a populated field. A manual merge may explicitly
// pick a different value. Keep all notes and files, as well as old work IDs.
export function combine(base: Entry, other: Entry, prefer: MetaField[] = [], merge = false): Entry {
  let result = place(base, [...foldersOf(base), ...foldersOf(other)])
  for (const field of metaKeys) {
    const placeholder = field==='title' && result.inferredTitle && !other.inferredTitle && !merge
    if (other[field] && (!result[field] || prefer.includes(field) || placeholder)) {
      Object.assign(result, { [field]: other[field] })
      if (field === 'title') result.inferredTitle=other.inferredTitle
      if (field === 'author') result.authorData = other.authorData
    }
  }
  if (result.kind === 'record') result.name = result.title
  result.tags = unique([...(base.tags || []), ...(other.tags || [])])
  result.zoteroKeys = unique([...(base.zoteroKeys || []), ...(other.zoteroKeys || [])])
  result.extracts = [...new Map([...(base.extracts || []), ...(other.extracts || [])]
    .map(x => [JSON.stringify([x.page, x.text]), x])).values()]
  result.star = base.star || other.star
  if (merge) {
    result.aliases = unique([...base.aliases || [], other.id, ...other.aliases || []])
    result.unread = base.unread && other.unread
  }
  const files = filesOf(base)
  for (const file of filesOf(other)) {
    if (!files.some(f => f.blobId === file.blobId || (f.digest && f.digest === file.digest))) files.push(file)
  }
  return setFiles(result, files)
}

export function catalogIndex(items: Entry[]) {
  const byId = new Map<string, Entry>()
  for (const item of items) {
    byId.set(item.id, item)
    for (const id of item.aliases || []) byId.set(id, item)
  }
  return byId
}

export function cleanDoi(value = '') {
  return value.trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, '').replace(/\s*\[doi\]$/i, '')
}
export function getArxiv(value = '') {
  return value.match(/(?:^|arxiv[:\s]+|arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)(\d{4}\.\d{4,5}(?:v\d+)?)(?:\b|$)/i)?.[1]
}
const normalized = (s = '') => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '')
function identifiers(item: Entry) {
  const doi = cleanDoi(item.doi).toLowerCase()
  const pmid = item.pmid?.trim() || ''
  const arxiv = getArxiv(item.arxiv || item.id.match(/^arxiv-(.*)$/)?.[1] || item.source)?.toLowerCase()
  const isbn = category(item) === 'book' ? (item.isbn || '').replace(/[-\s]/g, '').toUpperCase() : ''
  return {
    DOI: /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : '',
    PMID: /^\d+$/.test(pmid) ? pmid : '',
    arXiv: arxiv || '',
    ISBN: /^(?:\d{9}[\dX]|\d{13})$/.test(isbn) ? isbn : '',
  }
}
function names(item: Entry) {
  return (item.author || '').split(/[;；]/).slice(0, 12).map(s => normalized(s.includes(',') ? s.split(',')[0] : s.trim().split(/\s+/).at(-1))).filter(Boolean)
}
export type Duplicate = { item: Entry; reason: string; exact: boolean }
function identity(item: Entry) {
  const ids = identifiers(item)
  const keys = Object.entries(ids).filter(([,v]) => v).map(([k,v]) => k + ':' + v)
  const title = normalized(item.title)
  keys.push(...(item.zoteroKeys || []).map(k => 'Zotero:' + k))
  if (title && item.kind !== 'csv') keys.push('题名:' + title)
  return { ids, title, keys }
}
export class DuplicateIndex {
  private buckets = new Map<string, Map<string,Entry>>()
  constructor(items: Entry[] = []) { for (const item of items) this.add(item) }
  add(item: Entry) {
    for (const key of identity(item).keys) {
      let bucket = this.buckets.get(key)
      if (!bucket) this.buckets.set(key, bucket = new Map())
      bucket.set(item.id, item)
    }
  }
  find(item: Entry): Duplicate[] {
    const { ids, title, keys } = identity(item)
    const found = new Map<string,Duplicate>()
    for (const key of keys) {
      for (const other of this.buckets.get(key)?.values() || []) {
        if (other.id === item.id || found.has(other.id)) continue
        const otherIds = identifiers(other)
        const conflict = (Object.keys(ids) as (keyof typeof ids)[]).some(k => ids[k] && otherIds[k] && ids[k] !== otherIds[k])
        const similarTitle = key.startsWith('题名:')
        if (similarTitle && (conflict || !title ||
          (item.year && other.year && Math.abs(+item.year - +other.year) > 1) ||
          (item.author && other.author && !names(item).some(name => names(other).includes(name))))) continue
        const differentType = category(item) !== category(other) && [category(item),category(other)].every(type => type !== 'document')
        const exact = !conflict && !similarTitle && !differentType
        const reason = similarTitle ? '题名相同' : key.split(':')[0] + ' 相同' + (conflict ? '，其他编号冲突' : differentType ? '，类型不同' : '')
        found.set(other.id, { item: other, reason, exact })
      }
    }
    return Array.from(found.values()).sort((a,b) => Number(b.exact) - Number(a.exact))
  }
}
export function duplicates(items: Entry[]) {
  const index = new DuplicateIndex(items)
  return new Map(items.map(item => [item.id, index.find(item)] as const).filter(([,list]) => list.length))
}

export function matches(item: Entry, query: string, note = '') {
  if (!query.trim()) return true
  const haystack = [item.name, item.title, item.author, item.year, item.project, ...item.collections || [],
    ...item.tags || [], item.doi, item.pmid, item.arxiv, item.isbn, item.citekey, item.source, item.summary,
    item.journal, item.journalAbbr, item.conference, item.bookTitle, item.publisher, workTypes[category(item)],
    ...item.attachments?.map(f => f.name) || [], ...item.extracts?.map(e => e.text) || [], note].join(' ').toLowerCase()
  return query.toLowerCase().trim().split(/\s+/).every(term => haystack.includes(term))
}

export interface LibrarySearch { paperId?:string; query: string; filter: string; folder: string; tags: string[] }
export function filterMatches(item: Entry, filter: string, note: string, duplicate: boolean, cited: boolean) {
  switch (filter) {
    case '星标': return item.star
    case '未读': return item.unread
    case '有批注': return !!(note?.trim() || item.extracts?.length)
    case '缺少全文': case '仅题录': return item.kind === 'record'
    case '待补题录': return item.kind === 'pdf' && (!item.author || !item.year)
    case '数据表': return filesOf(item).some(f=>f.kind === 'csv')
    case '疑似重复': return duplicate
    case '已引用': return cited
    case '未分类': return !foldersOf(item).length
    case '有 PDF': return filesOf(item).some(f=>f.kind === 'pdf')
    default: return true
  }
}
