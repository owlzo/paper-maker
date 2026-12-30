import { cleanDoi, getArxiv, newWork, place, unique } from './catalog.ts'
import { array, fromCsl, nameFields, row, sourceUrl, str, yearOf, type Row } from './metadata.ts'
import type { Entry, Extract, WorkType } from './types.ts'

export interface ImportFile {
  name: string
  kind: 'pdf'|'csv'
  local?: File
  zoteroKey?: string
  digest?: string
}
export interface Incoming { work: Entry; files: ImportFile[]; standalone?: boolean }
export interface ImportSet { entries: Incoming[]; warnings: string[] }
export const emptySet = (): ImportSet => ({ entries: [], warnings: [] })
export function asRecords(works: Entry[]): Incoming[] { return works.map(work => ({work, files: []})) }

const zoteroTypes = new Map<string,WorkType>([
  ['journalArticle','article-journal'], ['conferencePaper','paper-conference'], ['book','book'],
  ['bookSection','chapter'], ['report','report'], ['thesis','thesis'], ['preprint','article'],
  ['webpage','webpage'], ['dataset','dataset'], ['computerProgram','document'],
])
const validKey = (s: string) => /^[A-Z0-9]{8}$/.test(s)
function unpack(value: unknown) {
  const outer = row(value)
  const data = outer.data && typeof outer.data === 'object' ? row(outer.data) : outer
  const key = str(data.key) || str(outer.key) || str(data.itemKey)
  return { key, data }
}

// Collection endpoints omit annotation grandchildren. Limit the follow-up
// query to PDF attachment keys returned by that exact collection.
export function annotationScopes(values:unknown[]) {
  const files=new Set<string>()
  for (const value of values) {
    const {key,data}=unpack(value)
    if (data.itemType==='attachment' && !data.deleted && !data.trashed && validKey(key) &&
        (data.contentType==='application/pdf' || /\.pdf$/i.test(str(data.filename)))) files.add(key)
  }
  const keys=[...files]
  const groups:string[]=[]
  for (let i=0;i<keys.length;i+=50) groups.push(keys.slice(i,i+50).join(','))
  return groups
}

// Resolve collection chains without recursively trusting imported object graphs.
export function collectionPaths(values: unknown[]) {
  const nodes = new Map(values.map(v => {
    const {key,data} = unpack(v)
    return [key,{ name: str(data.name), parent: str(data.parentCollection) || str(data.parent) }]
  }))
  const paths = new Map<string,string>()
  for (const key of nodes.keys()) {
    const chain: string[] = []
    const seen = new Set<string>()
    let current = key
    while (current && !seen.has(current) && seen.size < 48) {
      const node = nodes.get(current)
      if (!node) break
      seen.add(current)
      if (node.name) chain.unshift(node.name)
      current = node.parent
    }
    if (chain.length) paths.set(key, chain.join(' / '))
  }
  return paths
}

// No HTML is inserted into the DOM, including images or links inside notes.
export function noteText(text: string) {
  const entities: Record<string,string> = {nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
  return text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/(?:p|div|blockquote|h\d|li)\s*>|<br\s*\/?>/gi,'\n')
    .replace(/<\/?[a-z][^>]*>/gi,'')
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,(match,name:string) => {
      if (Object.hasOwn(entities, name)) return entities[name]
      const n = parseInt(name.startsWith('#x') ? name.slice(2) : name.slice(1),name.startsWith('#x') ? 16 : 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match
    }).replace(/\n\s*\n\s*\n/g,'\n\n').trim()
}
export function zoteroWork(d: Row, project: string): Entry | undefined {
  const type = str(d.itemType)
  const title = str(d.title)
  if (!type || !title || ['note','annotation','attachment'].includes(type)) return
  const authors = array(d.creators).map(row).filter(c =>
    !c.creatorType || ['author','programmer','artist','inventor','presenter'].includes(str(c.creatorType)))
  const tags = array(d.tags).map(v => str(row(v).tag) || str(v))
  const extra = str(d.extra)
  const ids = extra.split('\n')
  const field = (key:string) => ids.find(s=>s.toLowerCase().startsWith(key + ':'))?.split(/:\s*(.*)/)[1] || ''
  const source = sourceUrl(d.url)
  const doi = cleanDoi(str(d.DOI) || field('doi'))
  const pmid = str(d.PMID) || field('pmid') || source?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/)?.[1]
  const arxiv = getArxiv(source) || getArxiv(doi) || getArxiv(extra)
    || (/arxiv/i.test(str(d.repository) || str(d.archive)) ? getArxiv(str(d.archiveID) || str(d.archiveLocation)) : undefined)
  const workType = zoteroTypes.get(type) || 'document'
  return {
    ...newWork(project, title, workType), ...nameFields(authors),
    year: yearOf(d.date), summary: str(d.abstractNote), tags: unique(tags), source, doi, pmid, arxiv,
    isbn: str(d.ISBN), citekey: str(d.citationKey) || field('citation key'),
    journal: workType === 'article-journal' ? str(d.publicationTitle) : undefined,
    journalAbbr: str(d.journalAbbreviation), volume: str(d.volume), issue: str(d.issue),
    pageRange: str(d.pages) || str(d.articleNumber), conference: str(d.conferenceName),
    bookTitle: str(d.proceedingsTitle) || str(d.bookTitle) || (workType === 'paper-conference' ? str(d.publicationTitle) : ''),
    publisher: str(d.publisher) || str(d.university) || str(d.institution) || str(d.repository),
  }
}

function extract(d: Row): Extract | undefined {
  if (d.itemType === 'annotation') {
    const text = [str(d.annotationText), str(d.annotationComment)].filter(Boolean).join('\n')
    if (text) return { text, page: str(d.annotationPageLabel), origin: 'Zotero 批注' }
  } else {
    const text = noteText(str(d.note))
    if (text) return { text, origin: 'Zotero 笔记' }
  }
}

export function fromZotero(data: unknown[], paths: Map<string,string>, project: string, local = false): ImportSet {
  const result = emptySet()
  const byParent = new Map<string,Row[]>()
  const rows = data.map(unpack).filter(({data}) => !data.deleted && !data.trashed)
  let skipped = 0, unlinked = 0, otherFiles = 0, standaloneNotes = 0
  const visited=new Set<string>()
  for (const {key,data:d} of rows) {
    if (key && visited.has(key)) continue
    if (key) visited.add(key)
    const parent = str(d.parentItem)
    if (!parent) continue
    const siblings = byParent.get(parent) || []
    siblings.push({...d,key})
    byParent.set(parent, siblings)
  }
  for (const {key,data:d} of rows) {
    if (d.parentItem) continue
    if (d.itemType === 'note' || d.itemType === 'annotation') { standaloneNotes++; continue }
    const isFile = d.itemType === 'attachment'
    const work = isFile ? newWork(project, str(d.title) || str(d.filename)) : zoteroWork(d,project)
    if (!work) { skipped++; continue }
    const folders = array(d.collections).map(c => paths.get(str(c))).filter((c):c is string => !!c)
    const incoming: Incoming = { work: place(work,[...folders,project]), files: [], standalone: isFile }
    if (validKey(key)) incoming.work.zoteroKeys = [key]
    const notes: Extract[] = []
    const addNote = (record: Row) => {
      const note = extract(record)
      if (note) notes.push(note)
    }
    for (const note of array(d.notes)) addNote(typeof note === 'string' ? { note } : row(note))
    const children: Row[] = isFile ? [{...d,key}] : [...(byParent.get(key) || []), ...array(d.attachments).map(row)]
    for (const child of children) {
      if (child.itemType === 'note' || child.itemType === 'annotation') { addNote(child); continue }
      const filename = str(child.filename) || str(child.title)
      const attachmentKey = str(child.key)
      if (child.note) addNote(child)
      for (const annotation of byParent.get(attachmentKey) || []) addNote(annotation)
      if (str(child.contentType) === 'application/pdf' || /\.pdf$/i.test(filename)) {
        // Only a live, explicit API request can authorize local attachment keys.
        if (local && validKey(attachmentKey)) {
          const name = /\.pdf$/i.test(filename) ? filename : (filename || work.title || attachmentKey) + '.pdf'
          incoming.files.push({name, kind:'pdf', zoteroKey:attachmentKey})
        } else unlinked++
      } else otherFiles++
    }
    if (notes.length) incoming.work.extracts = notes
    if (isFile && !incoming.files.length) continue
    if (isFile && !incoming.work.title) incoming.work.title = incoming.work.name = incoming.files[0].name
    result.entries.push(incoming)
  }
  if (skipped) result.warnings.push('跳过 ' + skipped + ' 条缺少题名或类型的记录')
  if (unlinked) result.warnings.push(unlinked + ' 个 PDF 只有路径信息，请使用本机连接或 Zotero RDF 文件夹导入')
  if (otherFiles) result.warnings.push('略过 ' + otherFiles + ' 个非 PDF 附件')
  if (standaloneNotes) result.warnings.push('略过 ' + standaloneNotes + ' 条无所属文献的笔记或批注')
  return result
}

export function parseJson(text: string, project: string): ImportSet {
  const doc: unknown = JSON.parse(text.replace(/^\uFEFF/,''))
  const root = row(doc)
  const data = Array.isArray(doc) ? doc : Array.isArray(root.items) ? root.items :
    Array.isArray(root.references) ? root.references : [doc]
  if (data.some(d => unpack(d).data.itemType)) {
    const collections = Array.isArray(root.collections) ? root.collections : Object.values(row(root.collections))
    return fromZotero(data, collectionPaths(collections), project)
  }
  const items = data.map(d => fromCsl(row(d),project)).filter((item): item is Entry => !!item)
  const skipped = data.length - items.length
  return { entries: asRecords(items), warnings: skipped ? ['跳过 ' + skipped + ' 条缺少题名或类型的记录'] : [] }
}
