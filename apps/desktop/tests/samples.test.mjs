import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sampleRecords, sampleWorks, missingSamples, loadSampleFiles } from '../src/samplePapers.ts'
import { parseBibliography } from '../src/biblio.ts'
import { planImport, applyPlans } from '../src/imports.ts'
import { catalogIndex } from '../src/catalog.ts'
import { hooks } from './raw.mjs'
const { exampleDraft, hasExample } = await import('../src/paper.ts')
hooks.deregister()

test('the English draft resolves fresh sample records, RIS, legacy IDs and excludes Trash', () => {
  const samples = sampleRecords().entries.map(item=>item.work)
  const again = sampleRecords().entries.map(item=>item.work)
  const ris = parseBibliography(readFileSync(new URL('../../../output/compatibility/Zotero/AI论文.ris',import.meta.url),'utf8'),'Reading')
  for (const works of [samples,ris,samples.map(w=>({...w,id:'arxiv-'+w.arxiv.split('v')[0],source:'',arxiv:''}))]) {
    const library = catalogIndex(works)
    assert.ok(hasExample(library))
    assert.equal(sampleWorks(library)[0].title,'Attention Is All You Need')
    assert.ok(exampleDraft(library).title.includes('Neural Models'))
    assert.ok(!hasExample(catalogIndex([...works.slice(0,5),{...works[5],trashedAt:42}])))
  }
  assert.equal(new Set(samples.concat(again).map(w=>w.id)).size,12)
  assert.ok(samples.every(w=>w.kind==='record' && w.size===0 && w.project==='AI 论文'))
})

test('only fetch selected, missing attachments and preserve metadata if arXiv fails', async () => {
  const items = sampleRecords().entries.map(i=>i.work)
  items[0]={...items[0],kind:'pdf',name:'mine.pdf',size:7}
  const references = catalogIndex(items)
  const plans = await planImport(sampleRecords(),{items,digest:async()=>''})
  assert.ok(plans.every(plan=>plan.target))
  plans[1].enabled=false
  const requested = missingSamples(plans,references)
  assert.deepEqual(requested.map(v=>v.paper.name),['RAG.pdf','ResNet.pdf','DDPM.pdf','DeepSeek-R1.pdf'])
  const downloaded=[]
  const warnings = await loadSampleFiles(requested, async id=>{
    downloaded.push(id)
    if (id===items[3].arxiv) throw Error('offline')
    return new TextEncoder().encode('%PDF-1.7\n%%EOF').buffer
  },()=>{},new AbortController().signal,0)
  assert.equal(downloaded.length,4)
  assert.match(warnings[0],/ResNet.pdf/)
  const saved=[]
  const result = await applyPlans(plans,{references,saveAll:async works=>saved.push(...works),
    attach:async (work,name)=>({work:{...work,name},reused:false})},false,()=>{})
  assert.deepEqual([result.added,result.copied,result.skipped,result.linked],[0,3,1,5])
  assert.ok(saved.some(w=>w.id===items[3].id))
  assert.ok(saved.some(w=>w.name==='mine.pdf'))
})

test('skip further transfers on a user cancel or arXiv rate limit', async () => {
  for (const reason of ['cancel','429']) {
    const plans = await planImport(sampleRecords(),{items:[],digest:async()=>''})
    const controller = new AbortController()
    let calls=0
    const warnings = await loadSampleFiles(missingSamples(plans,new Map()),async()=>{
      calls++
      if (reason==='429') throw Error('arXiv 返回 429')
      controller.abort()
      return new Promise(()=>{})
    },()=>{},controller.signal,0)
    assert.equal(calls,1)
    assert.ok(warnings.length>0)
    assert.ok(plans.every(plan=>!plan.files.length))
  }
})
