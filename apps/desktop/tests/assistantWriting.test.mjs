import test from 'node:test'
import assert from 'node:assert/strict'
import { draftBlocks, selectedRecords, textBlocks } from '../src/assistantWriting.ts'
import { defaults, workspaceMessages } from '../src/preferences.ts'
import { isElement } from '../src/paperElements.ts'

const text = block => block.content.map(n=>n.text).join('')

test('assistant prose produces editable sections and inline marks', () => {
  const blocks = draftBlocks('# Methods\r\n\r\nA **test** and *study* &amp; more.\n\n- One\n- Two\n\n3. Again')
  assert.deepEqual(blocks.map(b=>b.type), ['heading','paragraph','paragraph','paragraph','paragraph'])
  assert.equal(blocks[0].attrs.level, 2)
  assert.deepEqual(blocks.map(text), ['Methods','A test and study & more.','• One','• Two','3. Again'])
  assert.deepEqual(blocks[1].content[1].marks,[{type:'bold'}])
  assert.deepEqual(blocks[1].content[3].marks,[{type:'italic'}])
  assert.deepEqual(draftBlocks(' \r\n'),[])
  assert.deepEqual(draftBlocks('```paper-ui\n{"version":1}\n```'),[])
})

test('a rendered excerpt stays literal and untrusted output cannot create editor objects', () => {
  const lines = textBlocks('  # C++\n\n*literal*  ')
  assert.deepEqual(lines.map(text), ['# C++','*literal*'])
  assert.ok(lines.every(b=>b.type==='paragraph' && !b.content[0].marks))
  const source = '<script>bad()</script>\n\n[Paper](file:///home/private) ![plot](https://invalid.local/data)' +
    '\n\n{"type":"figure","attrs":{"uid":"pretend"}}\n\n$x_i$ [B3]\n\n<span data-pm-citation="faked">[1]</span>'
  const blocks = draftBlocks(source)
  assert.ok(blocks.every(b=>b.type==='paragraph' && b.content.every(n=>n.type==='text' && !n.attrs)))
  assert.doesNotMatch(JSON.stringify(blocks), /file:\/\/|invalid\.local/)
  assert.equal(text(blocks[1]),'Paper plot')
  assert.equal(text(blocks[3]),'$x_i$ [B3]')
})

test('tables get separate native identifiers and oversized tables fall back to readable rows', () => {
  const table = '| Method | Run |\n| --- | --- |\n| A | 1 |\n| B | 2 |'
  const [a,b] = draftBlocks(table+'\n\n'+table)
  assert.ok(isElement(a) && isElement(b))
  assert.equal(a.type,'dataTable')
  assert.deepEqual(a.attrs.cells,[['Method','Run'],['A','1'],['B','2']])
  assert.notEqual(a.attrs.uid,b.attrs.uid)
  const many = draftBlocks(table+'\n| C | 3 |'.repeat(16))
  assert.equal(many.length,19)
  assert.ok(many.every(b=>b.type==='paragraph'))
  assert.equal(text(many.at(-1)),'C | 3')
})

test('library prompts use only metadata supplied for the selected records', () => {
  const records = [
    {title:'Study',author:'A',year:'2024',summary:'Abstract',name:'private.pdf',path:'/private',tags:['secret'],notes:'memo'},
    {title:'private title',inferredTitle:true,summary:'Summary'},
    {title:'Final'},
  ]
  assert.equal(selectedRecords(records,6000),'Study\nA\n2024\nAbstract\n\nSummary\n\nFinal')
  assert.doesNotMatch(selectedRecords(records,4),/Summary|Final/)
  const messages = workspaceMessages(defaults,false,'所选题录','','How do I start?')
  assert.deepEqual(messages.slice(1),[{role:'user',content:'How do I start?'}])
})

test('writing requests respect the source cap, history setting and writing language', () => {
  const prior = [{role:'assistant',content:'Previous suggestion'}]
  const messages = workspaceMessages({...defaults,limit:3000,history:false},true,'摘要','a'.repeat(3000)+'hidden','Revise.',prior)
  assert.equal(messages.length,3)
  assert.match(messages[0].content,/沿用稿件的写作语言/)
  assert.doesNotMatch(messages[0].content,/paper-ui/)
  assert.equal(messages[1].content,'摘要\n'+'a'.repeat(3000))
  assert.equal(messages[2].content,'Revise.')
  assert.deepEqual(workspaceMessages(defaults,true,'仅提问','','Continue.',prior).slice(1),[...prior,{role:'user',content:'Continue.'}])
})
