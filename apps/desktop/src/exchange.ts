import { invoke, isTauri } from '@tauri-apps/api/core'
import { toRis } from './biblio.ts'
import { exportCsl } from './metadata.ts'
import type { Entry } from './types'
import type { RdfOptions } from './zoteroExport'

export const formats = { json:'CSL JSON', ris:'RIS', bib:'BibTeX', rdf:'Zotero RDF' }
export type Format = keyof typeof formats

function download(data:Blob,name:string) {
  const a=document.createElement('a')
  a.href=URL.createObjectURL(data)
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  return true
}

export async function exportLibrary(items:Entry[],format:Format,options:RdfOptions,read:(id:string)=>Promise<ArrayBuffer>) {
  if (format==='rdf') {
    const name='Paper Maker - Zotero.zip'
    const {rdfArchive}=await import('./zoteroExport.ts')
    const bytes=await rdfArchive(items,options,read)
    if (isTauri()) return invoke<boolean>('save_archive',bytes,{headers:{'x-paper-name':btoa(name),'x-archive-kind':'library'}})
    return download(new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'application/zip'}),name)
  }
  const text = format === 'json' ? JSON.stringify(exportCsl(items),null,2) : format === 'ris' ? toRis(items) :
    (await import('./paper.ts')).exportBibTeX(items)
  const name = 'Paper Maker.'+format
  if (isTauri()) return invoke<boolean>('export_text',{text,name})
  return download(new Blob([text],{type:format==='json' ? 'application/json' : 'text/plain;charset=utf-8'}),name)
}
