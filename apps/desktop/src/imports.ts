import { invoke } from '@tauri-apps/api/core'
import { parseBibliography } from './biblio.ts'
import { combine, DuplicateIndex, filesOf, newWork, sha256, type Duplicate } from './catalog.ts'
import { fromCsl, row, type Row } from './metadata.ts'
import { asRecords, emptySet, parseJson, type ImportFile, type ImportSet, type Incoming } from './zotero.ts'
import { parseRdf, relativeFile } from './zoteroRdf.ts'
import type { Entry } from './types.ts'
import type { useLibrary } from './library.ts'

type Library = ReturnType<typeof useLibrary>
export function problem(error:unknown) {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : '请检查文件格式或存储空间'
}

export async function bibtex(text:string, project:string): Promise<ImportSet> {
  const {plugins} = await import('@citation-js/core')
  await import('@citation-js/plugin-bibtex')
  // Force a local file parser. Never hand arbitrary pasted strings to a URL resolver.
  const parsed = plugins.input.data(text,'@biblatex/text')
  const data = plugins.input.data(parsed,'@biblatex/entries+list')
  const rawByLabel = new Map(parsed.map(record=>[record.label,record.properties]))
  const works = data.map(input=>{
    const fields:Row = row(input)
    // Bibliographic identifiers and URLs are verbatim for Citation.js. Undo
    // conservative TeX escaping from an earlier export before exact matching.
    for (const key of ['DOI','URL']) {
      const value=fields[key]
      if (typeof value==='string') fields[key]=value.replace(/\\([_&%#$])/g,'$1')
    }
    const raw = rawByLabel.get(String(fields.id))
    if (raw?.eprint && /arxiv/i.test(raw.archiveprefix || raw.eprinttype || 'arxiv')) fields.arxiv = raw.eprint
    return fromCsl(fields,project)
  }).filter((entry): entry is Entry=>!!entry)
  const skipped = parsed.length - works.length
  return {entries:asRecords(works), warnings:skipped > 0 ? ['跳过 ' + skipped + ' 条未解析的记录'] : []}
}
async function parseFile(file:File,project:string,selected?: Map<string, File>):Promise<ImportSet> {
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (ext === 'pdf' || ext === 'csv') {
    if (!file.size || file.size > 100 * 1024 * 1024) throw Error('附件为空或超过 100 MB')
    if (ext === 'pdf' && !(await file.slice(0,1024).text()).includes('%PDF-')) throw Error('无效的 PDF')
    const work = newWork(project,file.name.slice(0,-4).replace(/_/g,' '))
    work.name = file.name
    work.inferredTitle = true
    return {entries:[{work,files:[{kind:ext,local:file,name:file.name}],standalone:true}],warnings:[]}
  }
  if (file.size > 32 * 1024 * 1024) throw Error('题录文件超过 32 MB，请按集合分批导出')
  const text = await file.text()
  switch (ext) {
    case 'rdf': return parseRdf(text,project,selected)
    case 'bib': case 'bibtex': case 'biblatex': return bibtex(text,project)
    case 'json': return parseJson(text,project)
    case 'ris': case 'enw': case 'nbib': {
      const works = parseBibliography(text,project)
      const count = (text.match(/^(?:TY\s*-|PMID\s*-|%0 )/gm) || []).length
      return { entries:asRecords(works), warnings:count > works.length ? ['跳过 '+(count-works.length)+' 条无题名记录'] : [] }
    }
    default: throw Error('不支持此格式，请选择题录、PDF 或 CSV')
  }
}
export async function readInputs(files: File[],project:string,folder=false):Promise<ImportSet> {
  const results = emptySet()
  const selected = new Map<string, File>()
  if (folder) {
    const rdf = files.filter(file=>file.webkitRelativePath.split('/').length === 2 && /\.rdf$/i.test(file.name))
    if (rdf.length !== 1) throw Error('请选择根目录中含一个 .rdf 文件的 Zotero 导出文件夹')
    for (const file of files) {
      const path = file.webkitRelativePath.split('/').slice(1).join('/')
      const key = relativeFile(path.replaceAll('%','%25'))
      if (key) selected.set(key,file)
    }
    files = rdf
  }
  for (const file of files) {
    try {
      const batch = await parseFile(file,project,selected)
      if (!batch.entries.length) results.warnings.push(file.name+' · 未找到带题名的文献')
      results.entries.push(...batch.entries)
      results.warnings.push(...batch.warnings)
    } catch (e) { results.warnings.push(file.name+' · '+problem(e)) }
  }
  return results
}

export interface Plan extends Incoming {
  choices: Duplicate[]
  enabled: boolean
  // Empty = import independently. Otherwise this is a work id or an earlier input id.
  target: string
}

export async function planImport(set: ImportSet,lib:Pick<Library,'items'|'digest'>):Promise<Plan[]> {
  const index = new DuplicateIndex(lib.items)
  const plans: Plan[] = []
  const sizes = new Map<number, {work: Entry; file:ReturnType<typeof filesOf>[number]}[]>()
  const hashes = new Map<string,Entry>()
  for (const work of lib.items) {
    for (const file of filesOf(work)) {
      const bucket = sizes.get(file.size) || []
      bucket.push({work,file})
      sizes.set(file.size,bucket)
    }
  }
  for (const incoming of set.entries) {
    const work = incoming.work
    let choices = index.find(work)
    const file = incoming.files[0]?.local
    const candidates = file && sizes.get(file.size)
    // A Zotero RDF may be bringing a full record for a PDF previously added
    // on its own. Never infer that two complete works sharing a supplement
    // are identical. Leave ambiguous matches for the preview.
    const enrich = !incoming.standalone && !choices.some(c=>c.exact) && candidates?.some(c=>c.work.inferredTitle)
    if (file && file.size<=100*1024*1024 && (incoming.standalone || enrich)) {
      try {
        const hash = await sha256(await file.arrayBuffer())
        incoming.files[0].digest = hash
        const found = new Map<string,Entry>()
        for (const candidate of candidates || []) {
          if (candidate.file.kind !== incoming.files[0].kind) continue
          if (enrich && (!candidate.work.inferredTitle || candidate.work.doi || candidate.work.pmid || candidate.work.arxiv || candidate.work.isbn)) continue
          try {
            if (await lib.digest(candidate.file) === hash) found.set(candidate.work.id,candidate.work)
          } catch { /* A missing legacy file is not a confirmed match. */ }
        }
        if (incoming.standalone) {
          const earlier=hashes.get(hash)
          if (earlier) found.set(earlier.id,earlier)
          if (!found.size) hashes.set(hash,work)
        }
        if (found.size) choices = [
          ...Array.from(found.values(), item=>({item,reason:enrich?'PDF 内容相同，补全题录':'文件内容相同',exact:true})),
          ...choices.filter(c=>!found.has(c.item.id)),
        ]
      } catch { /* The save step will report an unreadable attachment by name. */ }
    }
    const exact = choices.filter(c=>c.exact)
    const target = exact.length === 1 ? exact[0].item.id : ''
    plans.push({...incoming, choices, enabled:true,target})
    // A later row may point to a previous one even when the library was empty.
    if (!target) index.add(work)
  }
  return plans
}

export function groupPlans(plans: Plan[],existing: Map<string,Entry>, copyPdf: boolean) {
  const staged = new Map<string,Incoming>()
  const resolved = new Map<string,string>()
  let linked = 0, skipped = 0
  for (const plan of plans) {
    if (!plan.enabled) { skipped++; continue }
    const files = plan.files.filter(f=>copyPdf || !f.zoteroKey)
    if (plan.standalone && !files.length) { skipped++; continue }
    const dest = resolved.get(plan.target) || plan.target
    const earlier = staged.get(dest)
    const original = earlier?.work || existing.get(dest)
    const work = original ? combine(original,plan.work) : plan.work
    if (original) linked++
    resolved.set(plan.work.id,work.id)
    staged.set(work.id,{work, files:[...earlier?.files || [],...files],
      standalone: earlier ? earlier.standalone && plan.standalone : !original && plan.standalone})
  }
  return {staged, linked, skipped}
}

export async function applyPlans(plans: Plan[], lib:Pick<Library,'references'|'attach'|'saveAll'>, copyPdf:boolean, progress:(n:number,total:number)=>void) {
  const {staged,linked,skipped} = groupPlans(plans,lib.references,copyPdf)
  const created = new Set<string>()
  const saved = new Set<string>()
  const errors: string[] = []
  const plain: Entry[] = []
  let copied = 0, reused = 0, done = 0
  for (const {work,files} of staged.values()) {
    if (!lib.references.has(work.id)) created.add(work.id)
    if (!files.length) plain.push(work)
  }
  if (plain.length) {
    await lib.saveAll(plain)
    for (const item of plain) saved.add(item.id)
    done = plain.length
  }
  for (const incoming of staged.values()) {
    if (!incoming.files.length) continue
    progress(++done,staged.size)
    let work = incoming.work
    for (const file of incoming.files) {
      try {
        const bytes = await readBytes(file)
        const result = await lib.attach(work,file.name,file.kind,bytes)
        work = result.work
        if (result.reused) reused++
        else copied++
        saved.add(work.id)
      } catch (e) { errors.push(file.name + ' · ' + problem(e)) }
    }
    if (!saved.has(work.id) && !incoming.standalone) {
      try {
        await lib.saveAll([work])
        saved.add(work.id)
      } catch (e) { errors.push(work.title + ' · '+problem(e)) }
    }
  }
  const added = [...saved].filter(id=>created.has(id)).length
  return {added, linked, skipped, copied, reused, errors, ids:[...saved]}
}

export async function readBytes(file: ImportFile) {
  if (file.local) {
    if (file.local.size > 100*1024*1024) throw Error('单个附件最大 100 MB')
    return file.local.arrayBuffer()
  }
  if (file.zoteroKey) return invoke<ArrayBuffer>('zotero_pdf',{itemKey:file.zoteroKey})
  throw Error('附件不可用')
}

export async function zoteroPages(resource:'collections'|'items'|'annotations', collection:string, signal:AbortSignal, progress:(n:number,total?:number)=>void) {
  const data:unknown[] = []
  while (!signal.aborted) {
    const page = await invoke<{items:unknown[]; total:number|null}>('zotero_page',{resource,collection,start:data.length})
    signal.throwIfAborted()
    data.push(...page.items)
    progress(data.length,page.total ?? undefined)
    if (page.items.length === 0 || (page.total != null ? data.length >= page.total : page.items.length < 100)) break
    if (data.length >= 100000) throw Error('一次最多读取 10 万个对象，请选一个较小的集合')
  }
  signal.throwIfAborted()
  return data
}
