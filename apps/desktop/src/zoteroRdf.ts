import { collectionPaths, emptySet, noteText, zoteroWork, type ImportSet } from './zotero.ts'
import { place } from './catalog.ts'
import type { Extract } from './types.ts'

const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
function children(node: Element | undefined, name: string) {
  return node ? Array.from(node.children).filter(c => c.localName === name) : []
}
const first = (node: Element | undefined, name: string) => children(node, name)[0]
const text = (node: Element | undefined, name: string) => first(node,name)?.textContent?.trim() || ''
const ref = (node?: Element) => node?.getAttributeNS(rdf,'resource') || ''
const about = (node: Element) => node.getAttributeNS(rdf,'about') || ''

// Resolve only against File objects chosen with the RDF directory picker.
// Never read a path/URL supplied by an imported document.
export function relativeFile(path: string) {
  try {
    const normalized = decodeURIComponent(path).replaceAll('\\','/').replace(/^\.\//,'')
    if (normalized.includes(':') || normalized.includes('\0') || normalized.split('/').some(segment => !segment || segment === '..' || segment === '.')) return ''
    return normalized.normalize('NFC')
  } catch { return '' }
}
export function parseRdf(xml: string, project: string, selected = new Map<string,File>()): ImportSet {
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) throw Error('不支持含 DTD 或实体声明的 RDF')
  const root = new DOMParser().parseFromString(xml,'application/xml').documentElement
  if (root.localName !== 'RDF' || root.namespaceURI !== rdf || root.getElementsByTagName('parsererror').length) throw Error('无法识别 Zotero RDF，请重新导出')
  const entries = Array.from(root.children)
  const byRef = new Map(entries.filter(about).map(n => [about(n),n]))
  const linked = (node?: Element) => ref(node) ? byRef.get(ref(node)) : node?.firstElementChild || undefined
  const folders = entries.filter(n => n.localName === 'Collection')
  const membership = new Map<string,string[]>()
  for (const folder of folders) {
    for (const part of children(folder,'hasPart')) {
      const parents = membership.get(ref(part)) || []
      parents.push(about(folder))
      membership.set(ref(part),parents)
    }
  }
  const paths = collectionPaths(folders.map(f => ({
    key: about(f), name: text(f,'title'), parent: membership.get(about(f))?.[0],
  })))
  const attached = new Set(entries.flatMap(e => children(e,'link').map(ref)))
  const result = emptySet()
  let missing = 0, skipped = 0, unsupported = 0
  for (const node of entries) {
    const fileOnly = node.localName === 'Attachment'
    if (fileOnly && attached.has(about(node))) continue
    const itemType = fileOnly ? 'document' : text(node,'itemType')
    if (!itemType || ['note','annotation'].includes(itemType)) continue
    const container = linked(first(node,'isPartOf'))
    const ids = [...children(node,'identifier'),...children(container,'identifier')].map(n => n.textContent?.trim() || '')
    const identifier = (key:string) => ids.find(v => v.startsWith(key+' '))?.slice(key.length+1)
    const people = linked(first(node,'authors'))
    const creators = children(people,'li').map(li => {
      const person = linked(li) || li
      const lastName = text(person,'surname') || text(person,'name')
      const firstName = text(person,'givenName')
      return firstName ? {lastName,firstName} : {name:lastName}
    })
    const tags = children(node,'subject').filter(s => linked(s)?.localName !== 'LCC')
      .map(s => text(linked(s),'value') || s.textContent?.trim())
    const work = zoteroWork({
      itemType, title:text(node,'title'), creators, tags, date:text(node,'date') || text(node,'issued'),
      abstractNote:text(node,'abstract'), extra:text(node,'description'), citationKey:text(node,'citationKey'),
      DOI:identifier('DOI') || text(node,'DOI'), ISBN:identifier('ISBN'), url:ids.find(v=>/^https?:\/\//i.test(v)),
      pages:text(node,'pages'), volume:text(container,'volume') || text(node,'volume'),
      issue:text(container,'number') || text(node,'number'), journalAbbreviation:text(container,'alternative'),
      publicationTitle:text(container,'title'), publisher:text(linked(first(node,'publisher')),'name'),
      conferenceName:text(linked(first(node,'presentedAt')),'title'),
      proceedingsTitle:text(node,'proceedingsTitle'), bookTitle:text(node,'bookTitle') || text(container,'title'),
      repository:text(node,'repository'), archiveID:text(node,'archiveID'),
    },project)
    if (!work) { skipped++; continue }
    if (work.workType !== 'paper-conference' && work.workType !== 'chapter') work.bookTitle = undefined
    const notes: Extract[] = []
    for (const link of children(node,'isReferencedBy')) {
      const value = noteText(text(linked(link),'value'))
      if (value) notes.push({ text:value, origin:'Zotero 笔记' })
    }
    const files = []
    for (const file of fileOnly ? [node] : children(node,'link').map(linked)) {
      if (!file) { missing++; continue }
      const filePath = first(file,'path')
      const raw = ref(filePath) || text(file,'path')
      const path = relativeFile(raw)
      if (!/\.pdf$/i.test(raw) && text(file,'type') !== 'application/pdf') { unsupported++; continue }
      const local = path && selected.get(path)
      if (!local) { missing++; continue }
      const title=text(file,'title')
      // Keep the attachment title if the exporter stored a portable ASCII filename.
      const name=/^[^/\\]+\.pdf$/i.test(title) ? title : local.name
      files.push({local, kind:'pdf' as const, name})
    }
    if (fileOnly && !files.length) continue
    if (notes.length) work.extracts = notes
    const collections = (membership.get(about(node)) || []).map(key=>paths.get(key) || '')
    result.entries.push({work:place(work,[...collections,project]), files, standalone:fileOnly})
  }
  if (missing) result.warnings.push(missing + ' 个附件未找到。若要带入 PDF，请选整个 Zotero RDF 导出文件夹')
  if (unsupported) result.warnings.push('略过 ' + unsupported + ' 个非 PDF 附件')
  if (skipped) result.warnings.push('略过 ' + skipped + ' 条无题名记录')
  return result
}
