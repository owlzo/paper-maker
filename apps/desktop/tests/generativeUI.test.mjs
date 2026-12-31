import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chatTokens, replyTokens } from '../src/chatMarkdown.ts'
import { chartTable, initialValues, panelMarkdown, parsePanel, pointValues, tableData } from '../src/generativeUI.ts'
import { numericColumn, rowOrder, rowsTsv } from '../src/chatTable.ts'
import { quantity, formatValue, softmaxPercent } from '../src/panelMath.ts'
import { panelExamples, exampleMarkdown } from '../src/panelExamples.ts'
import { defaults, messagesFor, messagesForBlockTranslate, messagesForChunks, preferencesFrom, questionForChunks } from '../src/preferences.ts'

const control = { id:'n', min:1, max:10, label:'样本量', value:4, step:1 }
const chart = { type:'chart', title:'比较', labels:['A','B'], series:[{ name:'数值', values:['n^2','2*n'] }] }
const base = { version:1, title:'探索', controls:[control], blocks:[chart] }
const read = data => parsePanel(JSON.stringify({ ...base,...data }))

test('the documented provider example is a working panel',()=>{
  const guide = readFileSync(new URL('../../../docs/AI-交互回答.md',import.meta.url),'utf8')
  const fenced = guide.match(/```paper-ui\n([\s\S]*?)\n```/)
  assert.ok(fenced)
  const spec = parsePanel(fenced[1])
  assert.equal(spec.title,'点积缩放')
  assert.deepEqual(chartTable(spec.blocks[2],initialValues(spec)),[['项目','得分'],['原始','16'],['缩放后','2']])
})

test('parameter expressions have numeric precedence, declared names and bounded operators',()=>{
  const vars = new Set(['x','y'])
  const calc = s => quantity(s,vars)({x:3,y:4})
  assert.equal(calc('sqrt(x^2+y**2)'),5)
  assert.equal(calc('max(x,y) * (y-x) + min(x, .5)'),4.5)
  assert.equal(calc('2^3^2'),512)
  assert.equal(calc('-2^2+2^-2'),-3.75)
  assert.equal(calc('log2(8)+log10(100)-abs(-2)+1e-2'),3.01)
  assert.equal(calc('sin(pi/2)*cos(0) + log(exp(1))'),2)
  for (const input of ['','y x','1e9999','1+','missing','Math.random()','n.toString()','x[0]','x=2','fetch("url")','(x','x; y','sqrt(y,x)','2+'.repeat(54)+'1',{},null,Infinity]) {
    assert.throws(()=>calc(input), undefined, String(input))
  }
  assert.ok(Number.isNaN(calc('x/(y-4)')))
  assert.equal(formatValue(calc('sqrt(-1)')),'—')
  assert.equal(formatValue(0.000015),'1.50e-5')
  assert.equal(formatValue(12.356,'%'),'12.36%')
})

test('invalid, oversized and unsupported model components stay inert',()=>{
  for (const fields of [
    {version:2},{title:''},{description:'a'.repeat(24100)},{blocks:[]},{blocks:Array(7).fill(chart)},
    {blocks:[{type:'script', text:'console.log(1)'}]},{blocks:[{type:'chart',labels:['A'],series:chart.series}]},
    {blocks:[{...chart,series:[{ ...chart.series[0],transform:'arbitrary' }]}]},
    {blocks:[{type:'quiz',question:'A?',choices:['1','2'],answer:2,explanation:'x'}]},
    {blocks:[{type:'metrics',items:[{label:'bad',value:'not_declared'}]}]},
    {controls:[control,control]},{controls:[{...control,value:11}]},{controls:[{...control,step:0}]},
    {controls:[{...control,step:0.000001}]},{controls:[{...control,id:'constructor'}]},
    {controls:[{...control,id:'__proto__'}]},{controls:[{...control,id:'pi'}]},
    {controls:[{...control,id:'a.b'}]},{controls:[{...control,max:1}]},
    {followups:Array(4).fill('more')},
  ]) assert.equal(read(fields),null,JSON.stringify(fields).slice(0,130))
  assert.equal(parsePanel('{"unclosed":'),null)
  const valid = read({href:'https://test.invalid',onClick:'run',sources:['B1','B3','B1','url']})
  assert.deepEqual(valid.sources,['B1','B3'])
  assert.equal('onClick' in valid,false)
  assert.equal('href' in valid,false)
})

test('the model drives a new panel from a real Markdown fence and its snapshot follows input',()=>{
  const contents = {
    ...base, example:true, sources:['B3'], followups:['下一个问题'],
    blocks:[
      {type:'formula', tex:'\\sqrt{n}'},
      {type:'metrics', items:[{label:'平方根',value:'sqrt(n)'}]},
      chart,
      {type:'steps', items:[{title:'观察',text:'比较两个数'}]},
      {type:'quiz',question:'哪项更大？',choices:['A','B'],answer:0,explanation:'平方项更大'},
    ],
  }
  const markdown = '结论 [B3]\n\n```paper-ui\n'+JSON.stringify(contents)+'\n```\n\n再试试。'
  const code = chatTokens(markdown).find(t=>t.type==='code')
  assert.equal(code.lang,'paper-ui')
  const spec = parsePanel(code.text)
  assert.deepEqual(initialValues(spec),{n:4})
  assert.deepEqual(chartTable(spec.blocks[2],{n:9}),[['项目','数值'],['A','81'],['B','18']])
  const snapshot = panelMarkdown(spec,{n:9})
  for (const label of ['### 探索','示例数据','样本量 = 9','平方根  3','$$\n\\sqrt{n}\n$$','| A | 81 |','比较两个数','平方项更大','[B3]']) {
    assert.ok(snapshot.includes(label),label)
  }
  assert.doesNotMatch(snapshot,/paper-ui|下一|controls/)
})

test('text tables and calculated cells preserve labels and only accepted expressions change',()=>{
  const input = { type:'table', columns:['符号','位置','成本'], rows:[
    ['$P(x|y)$',1,{value:'n^2',unit:'MB'}],
    ['=1+1',null,{value:'n*2',unit:'MB'}],
  ] }
  const spec = read({blocks:[input]})
  const data = tableData(spec.blocks[0],{n:7})
  assert.deepEqual(data[1],['$P(x|y)$','1','49MB'])
  assert.deepEqual(data[2],['=1+1','—','14MB'])
  assert.ok(panelMarkdown(spec,{n:5}).includes('P(x\\|y)$ | 1 | 25MB'))
  assert.equal(rowsTsv(data,{column:2,descending:false}).split('\n')[1],"'=1+1\t—\t14MB")
  assert.equal(read({blocks:[{...input,rows:[['a']]}]}),null)
  assert.equal(read({blocks:[{...input,rows:[['a','b',{value:'alert()'}]]}]}),null)
})

test('sorting is numeric, stable and keeps missing data last without changing the source',()=>{
  const rows = [['ID','分数'],['A','1,100'],['B','−4.5'],['C','1.2'],['D','—'],['E','1.2'],['F','21%']]
  const asc = {column:1,descending:false}
  assert.ok(numericColumn(rows.slice(1).map(row=>row[1])))
  assert.deepEqual(rowOrder(rows,asc),[2,6,3,5,1,4])
  assert.deepEqual(rowOrder(rows,{...asc,descending:true}),[1,3,5,6,2,4])
  assert.deepEqual(rowOrder(rows),[1,2,3,4,5,6])
  assert.equal(rowsTsv(rows,asc).split('\n')[1],'B\t−4.5')
})

test('all example replies use exactly the model response format and softmax stays finite',()=>{
  for (const [i,{panel}] of panelExamples.entries()) {
    const code = chatTokens(exampleMarkdown(i))[0]
    assert.equal(code.lang,'paper-ui')
    const spec = parsePanel(code.text)
    assert.equal(spec.title,panel.title)
    assert.ok(!panelMarkdown(spec,initialValues(spec)).includes('NaN'))
  }
  const series = parsePanel(JSON.stringify(panelExamples[0].panel)).blocks.find(b=>b.type==='chart').series[0]
  const cold = pointValues(series,{T:.2})
  const warm = pointValues(series,{T:2})
  assert.ok(cold[0] > warm[0])
  for (const values of [cold,warm,softmaxPercent([1000,999,-3000])]) {
    assert.ok(Math.abs(values.reduce((a,b)=>a+b,0)-100)<1e-8)
  }
})

test('only opted-in questions receive the panel schema, never translations',()=>{
  const off = preferencesFrom({generativeUI:false})
  assert.equal(off.generativeUI,false)
  assert.equal(preferencesFrom({}).generativeUI,true)
  const chunks = [{blockId:'B3',page:1,section:'Abstract',docTitle:'Demo',markdown:'x'}]
  for (const make of [p => messagesFor(p,'abc','Q'), p => messagesForChunks(p,chunks,'Q')]) {
    assert.match(make(defaults)[0].content,/```paper-ui/)
    const code = chatTokens(make(defaults)[0].content).find(t=>t.type==='code')
    assert.ok(parsePanel(code.text))
    assert.doesNotMatch(make(off)[0].content,/paper-ui/)
    assert.match(make(off)[0].content,/Markdown/)
    assert.equal(make(defaults).at(-1).content,'Q')
  }
  for (const tr of [
    messagesFor(defaults,'abc'), messagesForBlockTranslate(defaults,[{id:'B1',text:'abc'}]),
    messagesForBlockTranslate(defaults,[{id:'B1',text:'abc'},{id:'B2',text:'def'}]),
  ]) assert.doesNotMatch(JSON.stringify(tr),/paper-ui/)
})

test('JSON provider fallbacks require the exact schema version and assistant opt-in',()=>{
  const json = JSON.stringify(base)
  const fenced = '```json\n'+json+'\n```'
  for (const value of [json, fenced]) {
    assert.equal(replyTokens(value,true)[0].lang,'paper-ui')
    assert.notEqual(replyTokens(value,false)[0].lang,'paper-ui')
  }
  for (const data of [ { ...base, version:undefined }, { version:1, title:'No blocks' }, { ...base,version:2 } ]) {
    assert.equal(replyTokens('```json\n'+JSON.stringify(data)+'\n```',true)[0].lang,'json')
  }
  assert.equal(replyTokens('> '+fenced.replaceAll('\n','\n> '),true)[0].tokens[0].lang,'json')
})

test('the jump targets exclude blocks left out by the model context limit',()=>{
  const chunks = ['B1','B2','B3'].map(blockId=>({
    blockId, page:1, section:'Results', docTitle:'Doc', markdown:'a'.repeat(9000),
  }))
  const prompt = questionForChunks(defaults,chunks,'Q')
  assert.deepEqual(prompt.sourceIds,['B1','B2'])
  assert.doesNotMatch(prompt.messages[1].content,/B3/)
  assert.deepEqual(questionForChunks(defaults,[{...chunks[0],markdown:'a'.repeat(18000)},chunks[1]],'Q').sourceIds,['B1'])
})
