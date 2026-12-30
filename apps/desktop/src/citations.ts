import CSL from 'citeproc'
import { shallowReactive } from 'vue'
import { parseStyle } from './localStyles.ts'
import { asCsl } from './metadata.ts'
import type { Entry } from './types'
import ieee from './csl/ieee.csl?raw'
import apa from './csl/apa.csl?raw'
import gb2015 from './csl/china-national-standard-gb-t-7714-2015-numeric.csl?raw'
import gb2025 from './csl/china-national-standard-gb-t-7714-2025-numeric.csl?raw'
import acm from './csl/association-for-computing-machinery.csl?raw'
import elsevier from './csl/elsevier-with-titles.csl?raw'
import springer from './csl/springer-socpsych-author-date.csl?raw'
import nature from './csl/nature.csl?raw'
import natureBrackets from './csl/nature-brackets.csl?raw'
import science from './csl/science.csl?raw'
import cell from './csl/cell.csl?raw'
import pnas from './csl/pnas.csl?raw'
import oxford from './csl/oxford-journals-scimed-author-date.csl?raw'
import plos from './csl/plos.csl?raw'
import ama from './csl/american-medical-association.csl?raw'
import lancet from './csl/the-lancet.csl?raw'
import nejm from './csl/the-new-england-journal-of-medicine.csl?raw'
import bmj from './csl/bmj.csl?raw'
import enUS from './csl/locales-en-US.xml?raw'
import enGB from './csl/locales-en-GB.xml?raw'
import zhCN from './csl/locales-zh-CN.xml?raw'
import credits from './csl/credits.txt?raw'
import license from './csl/citeproc-CPAL.txt?raw'

export const citationAttribution = '© Frank Bennett · citeproc-js implements the Citation Style Language'
export const citationNotices = credits + '\n\n' + license

export type Source = Pick<Entry, 'id' | 'title' | 'author' | 'year' | 'arxiv' | 'journal' | 'journalAbbr' |
  'volume' | 'issue' | 'pageRange' | 'doi' | 'workType' | 'conference' | 'bookTitle' | 'publisher' |
  'pmid' | 'isbn' | 'source' | 'authorData'>

export const groups = ['常用标准', '计算机与 AI', '综合科学', '生物医学', '本地导入'] as const
type StyleGroup = typeof groups[number]
type Example = '[1]' | '(1)' | '上标' | '方括号上标' | '作者年份' | '本地样式'

// Dependent journal definitions (in csl/dependent/) select an independent
// processor. Keep the journal ID on the draft even when another title shares it.
function choice(name: string, group: StyleGroup, xml: string, example: Example, keywords = '', short = name) {
  return { name, group, xml, example, keywords, short }
}
const builtin = {
  ieee: choice('IEEE 数字制', '常用标准', ieee, '[1]', '电气电子工程师学会'),
  apa: choice('APA 7 作者年份', '常用标准', apa, '作者年份', '美国心理学会'),
  'gb-2015': choice('GB/T 7714—2015', '常用标准', gb2015, '方括号上标', '中文 国标 顺序编码'),
  'gb-2025': choice('GB/T 7714—2025', '常用标准', gb2025, '方括号上标', '中文 国标 顺序编码'),
  'ieee-transactions-on-pattern-analysis-and-machine-intelligence':
    choice('IEEE TPAMI', '计算机与 AI', ieee, '[1]', 'PAMI 模式分析 机器智能'),
  'ieee-transactions-on-neural-networks-and-learning-systems':
    choice('IEEE TNNLS', '计算机与 AI', ieee, '[1]', '神经网络与学习系统'),
  'journal-of-the-acm': choice('Journal of the ACM', '计算机与 AI', acm, '[1]', 'JACM', 'JACM'),
  'artificial-intelligence': choice('Artificial Intelligence', '计算机与 AI', elsevier, '[1]', 'AIJ 人工智能 Elsevier'),
  'pattern-recognition': choice('Pattern Recognition', '计算机与 AI', elsevier, '[1]', 'PR 模式识别 Elsevier'),
  'machine-learning': choice('Machine Learning', '计算机与 AI', springer, '作者年份', 'ML 机器学习 Springer'),
  'neural-networks': choice('Neural Networks', '计算机与 AI', apa, '作者年份', '神经网络 APA'),
  'expert-systems-with-applications': choice('Expert Systems with Applications', '计算机与 AI', apa, '作者年份', 'ESWA 专家系统 APA', 'ESWA'),
  nature: choice('Nature', '综合科学', nature, '上标', '自然'),
  science: choice('Science', '综合科学', science, '(1)', '科学'),
  cell: choice('Cell', '综合科学', cell, '上标', '细胞'),
  pnas: choice('PNAS', '综合科学', pnas, '(1)', 'Proceedings of the National Academy of Sciences 美国国家科学院院刊'),
  'nature-communications': choice('Nature Communications', '综合科学', nature, '上标', '自然通讯 Nat Commun', 'Nat. Commun.'),
  'science-advances': choice('Science Advances', '综合科学', science, '(1)', '科学进展 Sci Adv', 'Sci. Adv.'),
  'scientific-reports': choice('Scientific Reports', '综合科学', natureBrackets, '[1]', '科学报告 Sci Rep'),
  bioinformatics: choice('Bioinformatics', '生物医学', oxford, '作者年份', '生物信息学 牛津'),
  'plos-one': choice('PLOS ONE', '生物医学', plos, '[1]', '公共科学图书馆'),
  'the-lancet': choice('The Lancet', '生物医学', lancet, '上标', '柳叶刀'),
  'the-new-england-journal-of-medicine': choice('The New England Journal of Medicine', '生物医学', nejm, '上标', 'NEJM 新英格兰医学杂志', 'NEJM'),
  jama: choice('JAMA', '生物医学', ama, '上标', 'AMA 美国医学会杂志 Journal of the American Medical Association'),
  bmj: choice('BMJ', '生物医学', bmj, '[1]', 'British Medical Journal 英国医学杂志'),
}
type LocalId = `local-${string}`
export type Style = keyof typeof builtin | LocalId
export const styles = shallowReactive<Record<Style,ReturnType<typeof choice>>>({...builtin})
export const styleIds = shallowReactive(Object.keys(styles) as Style[])
export const builtinCount = styleIds.length
export function savedStyle(value: unknown): Style {
  return typeof value === 'string' && Object.hasOwn(styles, value) ? value as Style : 'ieee'
}

function asItem(source: Source, index: number) {
  return asCsl(source, 'w' + index)
}

// Retain CSL formatting as text runs; never render title or author metadata as HTML.
function runs(value: string) {
  let italic = false, bold = false, superscript = false
  const parts = []
  for (const token of value.split(/([\u0002-\u0007])/)) {
    if (token === '\u0002') italic = true
    else if (token === '\u0003') italic = false
    else if (token === '\u0004') bold = true
    else if (token === '\u0005') bold = false
    else if (token === '\u0006') superscript = true
    else if (token === '\u0007') superscript = false
    else if (token) parts.push({ text: token, italic, bold, superscript })
  }
  return parts
}

type Reference = Source & {
  label: string; entry: string
  parts: ReturnType<typeof runs>; inline: ReturnType<typeof runs>
}

function processor(xml: string) {
  let items: ReturnType<typeof asItem>[] = []
  const engine = new CSL.Engine({
    retrieveLocale: language => language === 'en-GB' ? enGB : language.startsWith('zh') ? zhCN : enUS,
    retrieveItem: id => items[Number(id.slice(1))],
  }, xml, 'en-US')
  engine.setOutputFormat('text')
  const decorate = engine.fun.decorate
  decorate['@font-style'].italic = (_, text) => '\u0002' + text + '\u0003'
  decorate['@font-weight'].bold = (_, text) => '\u0004' + text + '\u0005'
  decorate['@vertical-align'].sup = (_, text) => '\u0006' + text + '\u0007'

  let previous = ''
  let result: Reference[] = []
  return (sources: Source[]) => {
    const key = JSON.stringify(sources)
    if (key === previous) return result
    engine.updateItems([])
    items = sources.map(asItem)
    engine.updateItems(items.map(item => item.id))
    const labels = items.map(({ id }) => runs(engine.makeCitationCluster([{ id }])))
    const [meta, entries] = engine.makeBibliography()
    result = entries.map((entry, i) => {
      const index = Number(meta.entry_ids[i][0].slice(1))
      const parts = runs(entry.trim()), inline = labels[index]
      return { ...sources[index], label: inline.map(p => p.text).join(''), inline, entry: parts.map(p => p.text).join(''), parts }
    })
    previous = key
    return result
  }
}

// Keep only the last two engines, so browsing all journals doesn't retain 17
// processors (and their previous manuscripts) in memory.
const recent = new Map<string, ReturnType<typeof processor>>()
export function formatCitations(sources: Source[], style: Style): Reference[] {
  if (!sources.length) return []
  const xml = styles[style].xml
  const format = recent.get(xml) ?? processor(xml)
  recent.delete(xml)
  recent.set(xml, format)
  if (recent.size > 2) recent.delete(recent.keys().next().value!)
  return format(sources)
}

// Store the original file, including author and licence, in import order so
// dependent styles can be resolved from the same local catalogue on restart.
const storageKey='pm.csl.v1'
const localFiles: {key:LocalId;xml:string}[]=[]
function register(xml:string,key:LocalId,persist:boolean):Style {
  const style = parseStyle(xml,styleIds.map(id=>styles[id].xml))
  const matching=styleIds.find(id=>styles[id].xml.trim()===style.xml && styles[id].name===style.title)
  if (matching) return matching
  const previous=localFiles.find(item=>item.xml===xml)
  if (previous) return previous.key
  const name = styleIds.some(id=>styles[id].name===style.title)?style.title+'（本地）':style.title
  const example={id:'trial',title:'Neural Networks',year:'2025',author:'Lee, Alex',journal:'Journal of Research'}
  let formatted:Reference[]
  try {
    formatted=processor(style.xml)([example,{...example,id:'second',year:'2024',title:'Language Models'}])
    if (formatted.length!==2 || formatted.some(ref=>!ref.label.trim()||!ref.entry.trim()||/CSL STYLE ERROR/.test(ref.entry))) throw Error()
  } catch {
    throw Error('样式试排失败。请确认此文件包含可用的正文引用和参考文献规则。')
  }
  if (persist) {
    const data=JSON.stringify([...localFiles,{key,xml}])
    if (new TextEncoder().encode(data).length>1024*1024) throw Error('本地样式已达到 1 MB 的存储上限。')
    try {localStorage.setItem(storageKey,data)}
    catch {throw Error('存储空间不足，未安装此样式。')}
  }
  localFiles.push({key,xml})
  styles[key]=choice(name,'本地导入',style.xml,formatted[0].label.includes('202')?'作者年份':'本地样式',style.sourceId,style.short)
  styleIds.push(key)
  return key
}

export async function installStyle(file:File) {
  if (!/\.csl$/i.test(file.name) || file.size>256*1024) throw Error('请选择不超过 256 KB 的 .csl 样式文件。')
  return register(await file.text(),('local-'+crypto.randomUUID()) as LocalId,true)
}
if(typeof window!=='undefined' && typeof DOMParser!=='undefined') {
  try {
    const files = JSON.parse(localStorage.getItem(storageKey) || '[]')
    if (Array.isArray(files)) for (const item of files) {
      if (!/^local-[a-f0-9-]{36}$/.test(item?.key) || typeof item.xml!=='string' || Object.hasOwn(styles,item.key)) continue
      try {register(item.xml,item.key,false)} catch { /* A bad style must not prevent opening other papers. */ }
    }
  } catch { /* Built-in styles remain available with storage disabled. */ }
}
