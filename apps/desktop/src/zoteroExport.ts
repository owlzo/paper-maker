import { category, cleanDoi, filesOf, foldersOf, getArxiv, unique } from './catalog.ts'
import { sourceUrl, structuredAuthors } from './metadata.ts'
import type { Attachment, Entry, WorkType } from './types.ts'

const classes: Record<WorkType, [string,string]> = {
  'article-journal':['Article','journalArticle'], 'paper-conference':['ConferenceProceedings','conferencePaper'],
  book:['Book','book'], chapter:['BookSection','bookSection'], article:['Document','preprint'],
  thesis:['Thesis','thesis'], report:['Report','report'], webpage:['Document','webpage'],
  dataset:['Data','dataset'], document:['Document','document'],
}
const header = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"',
  ' xmlns:z="http://www.zotero.org/namespaces/export#" xmlns:bib="http://purl.org/net/biblio#"',
  ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"',
  ' xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/"',
  ' xmlns:foaf="http://xmlns.com/foaf/0.1/" xmlns:link="http://purl.org/rss/1.0/modules/link/">',
].join('\n')
function escape(text:string) {
  return text.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&apos;')
}
const tag = (name:string, value?:string) => value ? '<'+name+'>'+escape(value)+'</'+name+'>' : ''
const link = (key:string, ref:string) => '<'+key+' rdf:resource="'+escape(ref)+'"/>'
const node = (name:string, id:string, body:string) => '<'+name+' rdf:about="'+id+'">'+body+'</'+name+'>'

function metadata(item:Entry) {
  const kind=category(item)
  const authors=structuredAuthors(item).map(a=>{
    const family = a.literal || [a['non-dropping-particle'],a.family,a.suffix].filter(Boolean).join(' ')
    const given = [a.given,a['dropping-particle']].filter(Boolean).join(' ')
    return '<rdf:li><foaf:Person>'+tag('foaf:surname',family)+tag('foaf:givenName',given)+'</foaf:Person></rdf:li>'
  })
  const arxiv=getArxiv(item.arxiv || item.source || item.id.replace(/^arxiv-/,''))
  const url=sourceUrl(item.source) || (arxiv ? 'https://arxiv.org/abs/'+arxiv : '')
  const extra=[item.pmid && 'PMID: '+item.pmid, arxiv && 'arXiv: '+arxiv].filter(Boolean).join('\n')
  const issue=tag('prism:volume',item.volume)+tag('prism:number',item.issue)
  const doi=cleanDoi(item.doi)
  let container = issue
  if (kind==='article-journal' && (item.journal || item.journalAbbr)) {
    container='<dcterms:isPartOf><bib:Journal>'+tag('dc:title',item.journal || item.journalAbbr)
      +tag('dcterms:alternative',item.journalAbbr)+issue+'</bib:Journal></dcterms:isPartOf>'
  } else if (kind==='chapter' && item.bookTitle) {
    container='<dcterms:isPartOf><bib:Book>'+tag('dc:title',item.bookTitle)+issue+'</bib:Book></dcterms:isPartOf>'
  }
  return [
    tag('z:itemType',classes[kind][1]),tag('dc:title',item.title),tag('dc:date',item.year),
    authors.length ? '<bib:authors><rdf:Seq>'+authors.join('')+'</rdf:Seq></bib:authors>' : '',
    tag('dcterms:abstract',item.summary),tag('dc:description',extra),tag('z:citationKey',item.citekey),
    tag('dc:identifier',doi && 'DOI '+doi),tag('dc:identifier',item.isbn && 'ISBN '+item.isbn),
    url && '<dc:identifier><dcterms:URI>'+tag('rdf:value',url)+'</dcterms:URI></dc:identifier>',
    item.publisher && '<dc:publisher><foaf:Organization>'+tag('foaf:name',item.publisher)+'</foaf:Organization></dc:publisher>',
    container,tag('bib:pages',item.pageRange),
    item.conference && '<bib:presentedAt><bib:Conference>'+tag('dc:title',item.conference)+'</bib:Conference></bib:presentedAt>',
    kind==='paper-conference' && tag('z:proceedingsTitle',item.bookTitle),
    kind==='chapter' && tag('z:bookTitle',item.bookTitle),
    kind==='article' && arxiv && tag('z:repository','arXiv')+tag('z:archiveID',arxiv),
    ...unique(item.tags || []).map(t=>tag('dc:subject',t)),
  ].filter(Boolean).join('')
}

interface Folder { id:string; name:string; refs:Set<string> }
export interface RdfOptions { pdf:boolean; notes?:Record<string,string> }
export function exportRdf(items: Entry[], options:RdfOptions) {
  const lines = [header]
  const folders = new Map<string,Folder>()
  const files: {path:string; file:Attachment}[] = []
  let notes=0
  for (const [i,item] of items.entries()) {
    const id='#item_'+(i+1)
    let body=metadata(item)
    for (const path of foldersOf(item)) {
      let prefix=''
      let parent:Folder|undefined
      for (const name of path.split(' / ').map(s=>s.trim()).filter(Boolean)) {
        prefix+='/'+name.length+':'+name
        let folder=folders.get(prefix)
        if (!folder) {
          folder={id:'#collection_'+(folders.size+1), name, refs:new Set()}
          folders.set(prefix,folder)
        }
        parent?.refs.add(folder.id)
        parent=folder
      }
      parent?.refs.add(id)
    }
    if (options.notes) {
      const entries=unique([options.notes[item.id] || '',...(item.extracts || []).map(n=>(n.page?'[p. '+n.page+']\n':'')+n.text)])
      for (const text of entries) {
        const ref='#note_'+(++notes)
        // The RDF value is a literal containing inert note HTML. Encode both layers.
        const html='<p>'+escape(text).replace(/\r\n?|\n/g,'<br/>')+'</p>'
        lines.push(node('bib:Memo',ref,tag('rdf:value',html)))
        body+=link('dcterms:isReferencedBy',ref)
      }
    }
    if (options.pdf) for (const file of filesOf(item)) {
      if (file.kind!=='pdf') continue
      const n=files.length+1
      const ref='#attachment_'+n
      const title=file.name.split(/[/\\]/).at(-1) || 'document.pdf'
      // Archive paths are generated locally, never copied from source paths.
      const stem=title.replace(/\.pdf$/i,'').replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,80).replace(/^-+|-+$/g,'')
      const path='files/'+n+'/'+(stem && !/^(?:aux|prn|nul|con|com\d|lpt\d)$/i.test(stem) ? stem : 'document')+'.pdf'
      files.push({path,file})
      lines.push(node('z:Attachment',ref,tag('z:itemType','attachment')+tag('dc:title',title)
        +link('z:path',path)+tag('link:type','application/pdf')+tag('z:linkMode','0')))
      body+=link('link:link',ref)
    }
    lines.push(node('bib:'+classes[category(item)][0],id,body))
  }
  for (const folder of folders.values()) {
    lines.push(node('z:Collection',folder.id,tag('dc:title',folder.name)+[...folder.refs].map(ref=>link('dcterms:hasPart',ref)).join('')))
  }
  lines.push('</rdf:RDF>')
  return {xml:lines.join('\n'),files}
}

export const zipLimit = 128 * 1024 * 1024
export async function rdfArchive(items:Entry[], options:RdfOptions, read:(id:string)=>Promise<ArrayBuffer>) {
  const {xml,files}=exportRdf(items,options)
  const {strToU8, zipSync}=await import('fflate')
  const rdf=strToU8(xml)
  if (rdf.length>32*1024*1024) throw Error('RDF 题录超过 32 MB，请缩小选择范围后分批导出')
  const data:Record<string,Uint8Array>={'Paper Maker.rdf':rdf}
  const tooLarge='压缩包超过 128 MB，请分批导出或取消勾选 PDF'
  if (files.reduce((n,{file})=>n+file.size,rdf.length)>zipLimit) throw Error(tooLarge)
  let total=rdf.length
  for (const {file,path} of files) {
    let bytes:ArrayBuffer
    try { bytes=await read(file.blobId) }
    catch { throw Error('无法读取 '+file.name+'，请检查附件或取消勾选 PDF') }
    if (bytes.byteLength!==file.size || !new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-')) {
      throw Error('附件内容异常，请检查 '+file.name)
    }
    total+=bytes.byteLength
    if (total>zipLimit) throw Error(tooLarge)
    data[path]=new Uint8Array(bytes)
  }
  // PDFs are normally compressed already. Avoid expensive recompression.
  const bytes=zipSync(data,{level:0})
  if (bytes.length>zipLimit) throw Error(tooLarge)
  return bytes
}
