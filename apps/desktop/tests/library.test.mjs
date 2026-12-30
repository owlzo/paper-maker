import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hooks } from './raw.mjs'
import {
  category, combine, catalogIndex, DuplicateIndex, duplicates, filesOf, fileTab, filterMatches,
  foldersOf, inFolder, matches, newWork, place, setFiles, tagsFrom,
} from '../src/catalog.ts'
import { applyPlans, bibtex, groupPlans, planImport, readInputs } from '../src/imports.ts'
import { parseBibliography, toRis } from '../src/biblio.ts'
import { exportCsl } from '../src/metadata.ts'
import { asRecords, parseJson, collectionPaths, fromZotero, noteText } from '../src/zotero.ts'
import { relativeFile } from '../src/zoteroRdf.ts'
import { citedIds, resolvedDraft, resolveSources } from '../src/referenceLinks.ts'

const { blankDraft, citationNode, exportBibTeX, paperTex, source } = await import('../src/paper.ts')
const { formatCitations } = await import('../src/citations.ts')
hooks.deregister()

const cp = 'TY  - CPAPER\nTI  - Machine Learning\nPY  - 2024\nT2  - Example Meeting\nC3  - Proceedings of Research\nAU  - Lee, An\nKW  - test\nKW  - ML\nPB  - ACM\nSP  - 33\nEP  - 41\nDO  - 10.1234/case_1\nER  -'
const article = () => parseBibliography(cp,'A')[0]
const sample = file => readFileSync(new URL('../../../output/'+file,import.meta.url),'utf8')
const project = JSON.parse(sample('pdf/AI%20论文/papers.json'))
const dummy = {items:[],digest: async f=>f.digest}

test('multi-collection membership is independent from files, papers and Unfiled', () => {
  const work = project[0]
  const both = place(work,['AI 论文','Overview','未分类','AI 论文'])
  assert.deepEqual(foldersOf(both),['AI 论文','Overview'])
  assert.equal(both.id,work.id)
  assert.equal(filesOf(both)[0].blobId,work.id)
  assert.equal(inFolder(both,'未分类'),false)
  assert.ok(inFolder(place(both,[]),'未分类'))
  assert.deepEqual(foldersOf(place(both,['Overview'])),['Overview'])
  assert.deepEqual(tagsFrom(' NLP;中文，论文； NLP\n 研究'),['NLP','中文','论文','研究'])
  assert.ok(matches({...both, tags:['NLP']},'overview 2017 nlp Transformer important','Important annotation'))
})

test('conference names survive RIS, CSL JSON, citation rendering, BibTeX and publisher export', async()=>{
  const item=article()
  const again=parseBibliography(toRis([item]),'B')[0]
  const json=parseJson(JSON.stringify(exportCsl([item])),'C').entries[0].work
  const bib=(await bibtex(exportBibTeX([item]),'D')).entries[0].work
  for(const copy of [item,again,json,bib]) {
    assert.equal(copy.workType,'paper-conference')
    assert.equal(copy.conference,'Example Meeting')
    assert.equal(copy.bookTitle,'Proceedings of Research')
    assert.equal(copy.journal,undefined)
    assert.equal(copy.year,'2024')
    assert.deepEqual(copy.tags,['test','ML'])
    assert.equal(copy.doi,'10.1234/case_1')
    assert.match(formatCitations([source(copy)],'ieee')[0].entry,/Proceedings of Research/)
    assert.match(exportBibTeX([copy]),/^@inproceedings/)
  }
})
test('NBIB preserves PMID and DOI without treating an ISSN as an issue',()=>{
  const [nb]=parseBibliography('PMID- 87654321\nTI  - Study\nJT  - Journal\nIS  - 0123-4567\nAID - 10.5555/demo [doi]\nOT  - Materials','未分类')
  assert.equal(nb.pmid,'87654321')
  assert.equal(nb.issue,undefined)
  assert.equal(nb.doi,'10.5555/demo')
  assert.equal(exportCsl([nb])[0].PMID,nb.pmid)
  assert.equal(parseBibliography(toRis([nb]),'B')[0].pmid,nb.pmid)
  assert.equal(matches(nb,'87654321 materials'),true)
  assert.equal(new DuplicateIndex([nb]).find({...nb,id:'other',doi:undefined})[0].reason,'PMID 相同')
})
test('the six existing AI papers match their CSL, RIS and BibTeX without conflating arXiv versions',async()=>{
  const fromBib = await bibtex(sample('compatibility/references.bib'),'Other')
  const fromJson = parseJson(sample('compatibility/references.json'),'Other')
  const ris = parseBibliography(sample('pdf/AI%20论文/AI%20论文.ris'),'Other')
  for (const batch of [fromBib,fromJson,{entries:asRecords(ris)}]) {
    const plans = await planImport(batch,{...dummy,items:project})
    assert.deepEqual(plans.map(p=>p.target),project.map(w=>w.id))
    const {staged,linked}=groupPlans(plans,catalogIndex(project),false)
    assert.equal(linked,6)
    assert.equal(staged.size,6)
    for(const {work} of staged.values()) {
      assert.deepEqual(foldersOf(work),['AI 论文','Other'])
      assert.equal(filesOf(work).length,1)
      assert.equal(category(work),'article')
    }
  }
  assert.equal(new DuplicateIndex([project[0]]).find({...project[0],id:'older',arxiv:'1706.03762v2'}).length,0)
})
test('duplicates are case insensitive, avoid conflict, and only propose a title match',async()=>{
  const base={...article(),pmid:'12345'}
  const next={...article(),doi:'https://doi.org/10.1234/CASE_1',title:'New title'}
  assert.ok(new DuplicateIndex([base]).find(next)[0].exact)
  const conflict={...next,pmid:'12346'}
  assert.equal(new DuplicateIndex([base]).find(conflict)[0].exact,false)
  const similar={...base,id:'similar',doi:'',pmid:''}
  assert.equal(new DuplicateIndex([base]).find(similar)[0].exact,false)
  assert.equal(new DuplicateIndex([base]).find({...similar,year:'2019'}).length,0)
  assert.equal(duplicates([base,{...similar,doi:'10.9999/distinct'}]).size,0)
  assert.equal(duplicates([base,{...similar,author:'Mai, James'}]).size,0)
  const candidates=[base,next,conflict,similar]
  const plans=await planImport({entries:asRecords(candidates)},dummy)
  assert.deepEqual(plans.map(p=>p.target),['',base.id,'',''])
  const reduced=groupPlans(plans,new Map(),false)
  assert.equal(reduced.staged.size,3)
  assert.equal(reduced.staged.get(base.id).work.title,base.title)
  plans[0].enabled=false
  assert.equal(groupPlans(plans,new Map(),false).staged.get(next.id).work.title,'New title')
})

test('two consecutive merges keep aliases, tags, files, notes, and produce one canonical reference',()=>{
  const file = id=>({blobId:id,name:id+'.pdf',kind:'pdf',size:50,digest:id})
  const a=setFiles({...article(),tags:['one'],extracts:[{origin:'PDF',text:'old note'}]},[file('a')])
  const b=setFiles({...article(),project:'B',title:'B',tags:['two']},[file('b')])
  const c={...article(),project:'C',title:'C',tags:['three']}
  const both=combine(b,a,['title'],true)
  assert.equal(both.title,a.title)
  const master=combine(c,both,[],true)
  const index=catalogIndex([master])
  assert.deepEqual(new Set(master.aliases),new Set([a.id,b.id]))
  assert.equal(index.get(a.id),master)
  assert.equal(index.get(b.id),master)
  assert.deepEqual(foldersOf(master),['C','B','A'])
  assert.deepEqual(master.tags,['three','two','one'])
  assert.ok(matches(master,'old note'))
  assert.ok(filterMatches(master,'有批注','',false,false))
  assert.deepEqual(filesOf(master).map(f=>fileTab(master,f)),[c.id,'file:a'])
  const draft=blankDraft()
  draft.template='ieee'
  draft.doc.content[0].content=[a,b,c].map(citationNode)
  const rendered=resolvedDraft(draft,index)
  const sources=resolveSources([a,b,c].map(source),index,source)
  const tex=paperTex(rendered,sources,formatCitations(sources,'ieee'))
  assert.equal(sources.length,1)
  assert.equal(citedIds(draft,index).get(c.id),3)
  assert.equal(tex.match(/\\cite\{pm1\}/g).length,3)
  assert.equal(tex.match(/@inproceedings/g).length,1)
  assert.equal(draft.doc.content[0].content[0].attrs.id,a.id)
  assert.equal(rendered.doc.content[0].content[0].attrs.id,c.id)
})

test('Zotero API child hierarchy, literal names, collections and notes are local and idempotent',()=>{
  const folders=collectionPaths([{key:'A',data:{name:'NLP'}},{key:'B',data:{name:'Papers',parentCollection:'A'}}])
  const raw=[
    {key:'8MN6TA24',data:{itemType:'conferencePaper',title:'A title',date:'2025-12-12',DOI:'10.1000/test',
      creators:[{creatorType:'author',name:'Science and Research'}, {creatorType:'author',firstName:'Ann',lastName:'Lee'},{creatorType:'editor',name:'Ed'}],
      tags:[{tag:'ML'},{tag:'ML'}],collections:['B','A'],extra:'PMID: 9876',conferenceName:'Expo',proceedingsTitle:'Proceedings'}},
    {key:'N86GJK74',data:{itemType:'note',parentItem:'8MN6TA24',note:'<p>First &amp; second</p><script>unsafe</script>'}},
    {key:'TC8MN2AT',data:{itemType:'attachment',parentItem:'8MN6TA24',filename:'Example.pdf',contentType:'application/pdf'}},
    {key:'AB249KPM',data:{itemType:'annotation',parentItem:'TC8MN2AT',annotationText:'Excerpt',annotationComment:'Check',annotationPageLabel:'iv'}},
    {key:'OTHERAA1',data:{itemType:'document',title:'Deleted',deleted:true}},
  ]
  const {entries}=fromZotero(raw,folders,'未分类',true)
  assert.equal(entries.length,1)
  const {work,files}=entries[0]
  assert.deepEqual(files,[{kind:'pdf',name:'Example.pdf',zoteroKey:'TC8MN2AT'}])
  assert.deepEqual(work.tags,['ML'])
  assert.equal(work.pmid,'9876')
  assert.deepEqual(foldersOf(work),['NLP / Papers','NLP'])
  assert.equal(work.author,'Science and Research; Lee, Ann')
  assert.equal(exportCsl([work])[0].author[0].literal,'Science and Research')
  assert.equal(work.extracts[0].text,'First & second')
  assert.equal(work.extracts[1].page,'iv')
  assert.equal(work.extracts[1].text,'Excerpt\nCheck')
  assert.equal(combine(work,work).extracts.length,2)
  const fileBatch=parseJson(JSON.stringify(raw),'未分类')
  assert.equal(fileBatch.entries[0].files.length,0)
  assert.ok(fileBatch.warnings.length)
  assert.equal(noteText('<img src="https://example.org/file">Text'),'Text')
})
test('Zotero RDF links are resolved only within the explicitly chosen folder',()=>{
  assert.equal(relativeFile('./files/32/A%20B.pdf'),'files/32/A B.pdf')
  for (const s of ['../boo.pdf','files/%2E%2E/local.pdf','file:///tmp/x.pdf','/tmp/f.pdf','C:\\dir\\test.pdf','https://example.org/test.pdf','bad%','\\0/../f']) {
    assert.equal(relativeFile(s),'')
  }
})

test('an invalid standalone file leaves no orphan but a missing attachment keeps the parent',async()=>{
  const files=await readInputs([new File(['bad'],'bad.pdf'),new File([cp],'good.ris')],'未分类')
  assert.equal(files.warnings.length,1)
  assert.equal(files.entries.length,1)
  const input={name:'file.pdf',kind:'pdf',local:new File(['%PDF-example'],'file.pdf')}
  const standalone={work:newWork('未分类','file.pdf'),files:[input],standalone:true}
  files.entries[0].files.push(input)
  files.entries.push(standalone)
  const plans=await planImport(files,dummy)
  const saved=[]
  const lib={references:new Map(),saveAll:async list=>saved.push(...list),attach:async()=>{throw Error('simulated failure')}}
  const result=await applyPlans(plans,lib,false,()=>{})
  assert.equal(saved.length,1)
  assert.equal(saved[0].title,'Machine Learning')
  assert.equal(result.errors.length,2)
  assert.equal(result.added,1)
})


test('collection annotation requests stay within the selected PDFs and never reuse imported paths',async()=>{
  const {annotationScopes}=await import('../src/zotero.ts')
  const pdfs=Array.from({length:51},(_,i)=>({key:String(i).padStart(8,'X'),data:{itemType:'attachment',contentType:'application/pdf'}}))
  const groups=annotationScopes([...pdfs,pdfs[0],{...pdfs[0],key:'bad/path'},{itemType:'attachment',key:'OTHER001',filename:'note.html'},
    {itemType:'attachment',key:'SKIP1234',filename:'skip.pdf',deleted:true}])
  assert.deepEqual(groups.map(s=>s.split(',').length),[50,1])
  assert.deepEqual(groups.join(',').split(','),pdfs.map(p=>p.key))
})

test('Zotero RDF exports only the chosen works and opt-in notes and files, with safe nested collections',async()=>{
  const {exportRdf,rdfArchive,zipLimit}=await import('../src/zoteroExport.ts')
  const {unzipSync,strFromU8}=await import('fflate')
  const bytes=new TextEncoder().encode('%PDF-1.7\nexample')
  const work=place({...article(),source:'https://example.org/?x=1&y=2',title:'A & B <test>\u0000',
    kind:'pdf',name:'../../../folder/CON.pdf',blobId:'library-path',size:bytes.length,
    attachments:[{blobId:'not-pdf',name:'private.csv',kind:'csv',size:4}],zoteroKeys:['PRIVATE1'],
    aliases:['old-reference'],extracts:[{origin:'mark',text:'new quote',page:'vii'}],
    author:'Research & Development',authorData:'[{"literal":"Research & Development"}]'}, ['Reading / Papers','AI','Reading'])
  const plain=exportRdf([work],{pdf:false})
  assert.equal(plain.files.length,0)
  assert.doesNotMatch(plain.xml,/PRIVATE1|old-reference|library-path|attachment_|private.csv|CON.pdf|new quote|\u0000/)
  assert.match(plain.xml,/A &amp; B &lt;test&gt;/)
  assert.match(plain.xml,/<foaf:surname>Research &amp; Development/)
  assert.match(plain.xml,/x=1&amp;y=2/)
  assert.match(plain.xml,/<z:itemType>conferencePaper/)
  assert.equal((plain.xml.match(/<z:Collection /g)||[]).length,3)
  assert.equal((plain.xml.match(/hasPart rdf:resource="#item_1"/g)||[]).length,3)
  assert.equal((plain.xml.match(/hasPart rdf:resource="#collection_2"/g)||[]).length,1)
  const options={pdf:true,notes:{[work.id]:'<img src="bad"/>\nA & B',ignored:'private text'}}
  const data=unzipSync(await rdfArchive([work],options,async id=>{assert.equal(id,'library-path');return bytes.buffer}))
  assert.deepEqual(Object.keys(data),['Paper Maker.rdf','files/1/document.pdf'])
  assert.deepEqual(data['files/1/document.pdf'],bytes)
  const xml=strFromU8(data['Paper Maker.rdf'])
  assert.doesNotMatch(xml,/private text|private.csv|\.\/|library-path|<img|&lt;img/)
  assert.match(xml,/&amp;lt;img/)
  assert.match(xml,/\[p. vii\]/)
  assert.match(xml,/rdf:resource="files\/1\/document.pdf"/)
  await assert.rejects(rdfArchive([{...work,size:zipLimit+1}],options,async()=>assert.fail()),/128 MB/)
  await assert.rejects(rdfArchive([work],options,async()=>new ArrayBuffer(0)),/附件内容异常/)
  await assert.rejects(rdfArchive([work],options,async()=>{throw Error('unavailable')}),/无法读取/)
})

test('local RDF enriches an untitled PDF, protects manually edited titles and flags ambiguous file matches', async()=>{
  const { sha256 }=await import('../src/catalog.ts')
  const file=new File(['%PDF-1.7\nX'],'import.pdf')
  const original=(await readInputs([file],'Files')).entries[0].work
  const digest=await sha256(await file.arrayBuffer())
  const work=setFiles(original,[{blobId:'single-file',kind:'pdf',name:'import.pdf',size:file.size,digest}])
  const data={entries:[{work:article(),files:[{name:file.name,local:file,kind:'pdf'}]}]}
  const plans=await planImport(data,{...dummy,items:[work]})
  assert.equal(plans[0].target,work.id)
  const enriched=groupPlans(plans,catalogIndex([work]),false).staged.get(work.id).work
  assert.equal(enriched.id,work.id)
  assert.equal(enriched.inferredTitle,undefined)
  assert.equal(enriched.title,article().title)
  assert.equal(enriched.doi,article().doi)
  assert.deepEqual(foldersOf(enriched),['Files','A'])
  const manual={...work,id:'annotated',title:'Hand-picked title',inferredTitle:undefined}
  assert.equal((await planImport(data,{...dummy,items:[manual]}))[0].target,'')
  const pdf=await readInputs([file],'Import')
  const ambiguous=await planImport(pdf,{...dummy,items:[manual,work]})
  assert.equal(ambiguous[0].target,'')
  assert.equal(ambiguous[0].choices.length,2)
})
