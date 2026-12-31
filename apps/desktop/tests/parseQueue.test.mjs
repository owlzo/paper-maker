import assert from 'node:assert/strict'
import test from 'node:test'
import { createParseQueue, localDay, selectPdfs } from '../src/parseQueue.ts'
import { defaults, preferencesFrom } from '../src/preferences.ts'

const cloud = { provider: 'cloud', base: 'https://example.invalid', key: 'temporary-fixture' }
const entry = (id, extra = {}) => ({ kind: 'pdf', id, size: 500, name: id+'.pdf', title: 'Demo', ...extra })
function example() {
  const x = {
    now: new Date(2026, 5, 21, 10, 25).getTime(),
    config: cloud, parsed: new Set(), deleted: new Set(),
    submitted: [], saved: new Map(), persisted: undefined,
    limits: { parseDailyLimit: 2, parseInterval: 20 },
    execute: async () => {},
  }
  x.create = async () => {
    const q = createParseQueue({
      now: () => x.now, config: () => x.config, limits: () => x.limits,
      exists: id => !x.deleted.has(id), parsed: id => x.parsed.has(id),
      journal: {
        async read() { return structuredClone({ jobs: [...x.saved.values()], ledger: x.persisted }) },
        async save(ledger, changed, removed) {
          if (x.badDisk) throw Error('storage unavailable')
          x.persisted = structuredClone(ledger)
          for (const id of removed) x.saved.delete(id)
          for (const job of changed) x.saved.set(job.id, structuredClone(job))
        },
      },
      run: async (job, progress, signal) => {
        assert.equal(x.saved.get(job.id)?.state, 'running', 'checkpoint must precede transport')
        x.submitted.push(job.id)
        await x.execute(job, progress, signal)
        if (!signal.aborted) x.parsed.add(job.id)
      },
    })
    await q.init()
    return q
  }
  return x
}

test('preflight selects primary PDFs, optional attachments, deduplicates and filters a 5k library', () => {
  const entries = [entry('one',{attachments:[{blobId:'extra', kind:'pdf',name:'supplement.pdf',size:40}]}),
    entry('two',{blobId:'one'}), entry('data',{kind:'csv'}), entry('metadata',{kind:'record'}),
    entry('already'), entry('waiting'), entry('trash',{trashedAt:200}), entry('big',{size:101*1024**2})]
  const args = [entries, new Set(['already']), new Map([['waiting',{ state:'waiting' }]])]
  const plan = selectPdfs(...args)
  assert.deepEqual(plan.files.map(f=>f.id), ['one'])
  assert.deepEqual(plan.skipped,{noPdf:2,parsed:1,queued:1,duplicate:1,tooLarge:1})
  assert.equal(plan.extra,1)
  assert.deepEqual(selectPdfs(...args,true).files.map(f=>f.id),['one','extra'])
  assert.equal(selectPdfs(Array.from({length:5000},(_,i)=>entry(String(i))),new Set(),new Map()).files.length,5000)
})

test('only one job, spacing, reader priority, pause after current and no credentials in the journal',async()=>{
  const x=example(), q=await x.create()
  let release
  const held=new Promise(resolve=>{release=resolve})
  x.execute=()=>held
  assert.equal(q.enqueue(['a','b','a']),2)
  assert.equal(q.enqueue(['a']),0)
  const first=q.pump()
  await q.pump()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(x.submitted,['a'])
  q.enqueue(['c'],true)
  q.pause(true)
  release()
  await first
  assert.equal(q.due(x.now).reason,'paused')
  q.pause(false)
  assert.equal(q.due(x.now).time,x.now+20000)
  x.now+=20000
  await q.pump()
  assert.deepEqual(x.submitted,['a','c'])
  assert.ok(!JSON.stringify([...x.saved.values()]).includes(cloud.key))
  assert.equal(q.due(x.now).reason,'tomorrow')
  x.now=q.due(x.now).time
  assert.equal(new Date(x.now).getHours(),0)
  await q.pump()
  assert.equal(q.ledger.used,1)
  assert.equal(q.ledger.day,localDay(x.now))
  assert.deepEqual(x.submitted,['a','c','b'])
})

test('cancel in flight and drop deleted, cached or unconfirmed destinations before upload',async()=>{
  const x=example(), q=await x.create()
  q.enqueue(['a','b','c','d'])
  x.execute=async(job, _, signal)=>{
    q.remove([job.id])
    assert.ok(signal.aborted)
    throw Error('canceled')
  }
  await q.pump()
  assert.equal(q.jobs.has('a'),false)
  x.deleted.add('b')
  x.parsed.add('c')
  x.now+=20000
  await q.pump()
  await q.pump()
  x.config={...cloud,base:'https://different.invalid'}
  await q.pump()
  assert.deepEqual(x.submitted,['a'])
  assert.equal(q.due(x.now).reason,'settings')
  assert.equal(q.jobs.size,1)
  x.config=null
  assert.equal(q.enqueue(['keyless']),0)
})

test('cloud resume after throttling reuses batch id with a spent daily budget',async()=>{
  const x=example(), q=await x.create()
  x.limits.parseDailyLimit=1
  x.execute=async(_,progress)=>{
    progress({stage:'submitted',message:'ready',batchId:'batch-123'})
    throw 'HTTP 429'
  }
  q.enqueue(['a','b'])
  await q.pump()
  assert.equal(q.due(x.now).reason,'cooldown')
  const resumed=await x.create()
  assert.equal(resumed.due(x.now).time,x.now+60000)
  x.now+=60000
  x.execute=async(job)=>{ assert.equal(job.batchId,'batch-123') }
  await resumed.pump()
  assert.equal(resumed.ledger.used,1)
  assert.equal(resumed.jobs.get('a').state,'done')
  assert.equal(resumed.due(x.now).reason,'tomorrow')
})

test('quota, invalid credentials and individual document failure are handled separately',async()=>{
  const x=example(), q=await x.create()
  x.limits.parseDailyLimit=5000
  q.enqueue(['a','b'])
  x.execute=async()=>{throw 'MinerU 返回错误 -60018'}
  await q.pump()
  assert.equal(q.due(x.now).reason,'tomorrow')
  x.now=q.due(x.now).time
  x.execute=async()=>{throw 'HTTP 401'}
  await q.pump()
  assert.equal(q.due(x.now).reason,'paused')
  q.pause(false)
  x.execute=async()=>{throw '单个文档超限'}
  x.now+=20000
  await q.pump()
  assert.equal(q.jobs.get('a').state,'failed')
  assert.equal(q.next.value.id,'b')
  x.now+=20000
  x.execute=async()=>{}
  await q.pump()
  q.retry(['a'])
  assert.equal(q.next.value.id,'a')
})

test('a crash during upload does not silently resubmit it, local parsing bypasses cloud accounting',async()=>{
  const x=example()
  x.config={provider:'local',base:'http://127.0.0.1:8090'}
  const q=await x.create()
  q.enqueue(['a','b'])
  x.execute=async()=>{const restored=await x.create(); assert.equal(restored.jobs.get('a').state,'failed')}
  await q.pump()
  assert.equal(q.ledger.used,0)
  assert.deepEqual(x.submitted,['a'])
  x.badDisk=true
  x.now+=20000
  await q.pump()
  assert.ok(q.error.value)
  assert.deepEqual(x.submitted,['a'])
})

test('preference limits and translation visibility are independent from a legacy layout',()=>{
  assert.equal(defaults.parseDailyLimit,5000)
  assert.equal(preferencesFrom({parseDailyLimit:0,parseInterval:0}).parseInterval,20)
  assert.equal(preferencesFrom({parseDailyLimit:10001}).parseDailyLimit,5000)
  assert.equal(preferencesFrom({parseDailyLimit:75}).parseDailyLimit,75)
  assert.equal(preferencesFrom({bilingualLayout:'side'}).showTranslations,true)
  assert.equal(preferencesFrom({showTranslations:false}).showTranslations,false)
})
