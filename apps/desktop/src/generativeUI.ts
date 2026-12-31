import { formatValue, quantity, softmaxPercent, type Quantity, type Values } from './panelMath.ts'

export type Control = { id:string; label:string; value:number; min:number; max:number; step:number }
type Metric = { label:string; value:Quantity; unit:string }
export type Series = { name:string; unit:string; values:Quantity[]; softmax:boolean }
export type Chart = { type:'chart'; title:string; labels:string[]; series:Series[]; view:'bar'|'line'|'table' }
type Cell = string | { value:Quantity; unit:string }
export type DataTable = { type:'table'; title:string; columns:string[]; rows:Cell[][] }
export type PanelBlock =
  | Chart
  | DataTable
  | { type:'metrics'; items:Metric[] }
  | { type:'formula'; tex:string }
  | { type:'steps'; items:{title:string; text:string}[] }
  | { type:'quiz'; question:string; choices:string[]; answer:number; explanation:string }

export interface PanelSpec {
  title:string
  description:string
  example:boolean
  controls:Control[]
  blocks:PanelBlock[]
  sources:string[]
  followups:string[]
}

type Data = Record<string, unknown>
function object(value: unknown): Data {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw Error('需要对象')
  return value as Data
}
function text(value: unknown, max = 80): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error('文字长度无效')
  return value.trim()
}
function optional(value: unknown, max = 80) {
  return value === undefined || value === '' ? '' : text(value, max)
}
function number(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('需要有限数值')
  return value
}
function items(value: unknown, max: number, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw Error('列表长度无效')
  return value
}
function control(input: unknown, ids: Set<string>): Control {
  const c = object(input)
  const id = text(c.id,16)
  const min = number(c.min)
  const max = number(c.max)
  const step = number(c.step ?? 1)
  const value = number(c.value)
  if (!/^[a-zA-Z]\w*$/.test(id) || id === 'pi' || Object.hasOwn(Object.prototype,id) || ids.has(id)
    || !(max > min) || step <= 0 || step > max - min || (max - min) / step > 100000
    || value < min || value > max) throw Error('滑杆参数无效')
  ids.add(id)
  return { id, min, max, step, value, label:text(c.label,48) }
}

function readBlock(raw: unknown, ids: Set<string>): PanelBlock {
  const b = object(raw)
  switch (b.type) {
    case 'formula': return { type:b.type, tex:text(b.tex,1500) }
    case 'metrics': return { type:b.type, items:items(b.items,6).map(raw => {
      const item = object(raw)
      return { label:text(item.label,40), value:quantity(item.value,ids), unit:optional(item.unit,14) }
    }) }
    case 'chart': {
      const labels = items(b.labels,36).map(label => typeof label === 'number' ? String(number(label)) : text(label,60))
      const series = items(b.series,6).map(raw => {
        const s = object(raw)
        const values = items(s.values,labels.length,labels.length).map(v => quantity(v,ids))
        if (s.transform !== undefined && s.transform !== 'softmax') throw Error('不支持的变换')
        const softmax = s.transform === 'softmax'
        return { name:text(s.name,40), unit:softmax ? '%' : optional(s.unit,14), values, softmax }
      })
      return { type:b.type, title:optional(b.title), labels, series,
        view:b.view === 'line' || b.view === 'table' ? b.view : 'bar' }
    }
    case 'table': {
      const columns = items(b.columns,10).map(label => text(label,60))
      const rows = items(b.rows,36).map(row => items(row,columns.length,columns.length).map(raw => {
        if (raw === null || raw === '') return '—'
        if (typeof raw === 'string') return text(raw,360)
        if (typeof raw === 'number') return String(number(raw))
        const cell = object(raw)
        return { value:quantity(cell.value,ids), unit:optional(cell.unit,14) }
      }))
      return { type:b.type, title:optional(b.title), columns, rows }
    }
    case 'steps': return { type:b.type, items:items(b.items,8).map(raw => {
      const item = object(raw)
      return { title:text(item.title), text:text(item.text,1200) }
    }) }
    case 'quiz': {
      const choices = items(b.choices,6,2).map(choice => text(choice,180))
      const answer = number(b.answer)
      if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length) throw Error('选项编号无效')
      return { type:b.type, question:text(b.question,300), choices, answer, explanation:text(b.explanation,900) }
    }
    default: throw Error('未知组件')
  }
}

// An explicit allowlist, never a Vue template, HTML, arbitrary component name,
// URL, event handler, or tool invocation taken from a model response.
export function parsePanel(source: string, requireVersion = false): PanelSpec | null {
  if (source.length > 24000) return null
  try {
    const data = object(JSON.parse(source))
    if ((requireVersion || data.version !== undefined) && data.version !== 1) return null
    const ids = new Set<string>()
    const controls = items(data.controls ?? [],4,0).map(raw => control(raw,ids))
    const blocks = items(data.blocks,6).map(raw => readBlock(raw,ids))
    const sources = items(data.sources ?? [],12,0).map(id => text(id,12)).filter(id => /^B\d+$/.test(id))
    const followups = items(data.followups ?? [],3,0).map(q => text(q,140))
    return { title:text(data.title), description:optional(data.description,400), example:data.example === true,
      controls, blocks, sources:[...new Set(sources)], followups }
  } catch {
    return null
  }
}

export function initialValues(spec: PanelSpec): Values {
  return Object.fromEntries(spec.controls.map(c => [c.id,c.value]))
}
export function pointValues(series: Series, input: Values): number[] {
  const numbers = series.values.map(f => f(input))
  return series.softmax ? softmaxPercent(numbers) : numbers
}
export function parameterSummary(controls: Control[], values: Values) {
  return controls.map(c => c.label + ' = ' + formatValue(values[c.id])).join('，')
}

export function chartTable(chart: Chart, values: Values) {
  const columns = chart.series.map(s => pointValues(s,values).map(v => formatValue(v,s.unit)))
  return [['项目', ...chart.series.map(s => s.name)], ...chart.labels.map((label,i) => [label, ...columns.map(c => c[i])])]
}
export function tableData(table: DataTable, values: Values) {
  return [table.columns, ...table.rows.map(row => row.map(cell =>
    typeof cell === 'string' ? cell : formatValue(cell.value(values),cell.unit)))]
}

// The conversation retains the spec for later interaction. Copies and notes
// describe the user's current results even in apps that only display text.
export function panelMarkdown(spec: PanelSpec, values: Values): string {
  const sections = ['### ' + spec.title, spec.example ? '示例数据' : '', spec.description, parameterSummary(spec.controls,values)]
  for (const block of spec.blocks) {
    switch (block.type) {
      case 'formula': sections.push('$$\n'+block.tex+'\n$$'); break
      case 'metrics': sections.push(block.items.map(m => '- '+m.label+'  '+formatValue(m.value(values),m.unit)).join('\n')); break
      case 'steps': sections.push(block.items.map((item,i) => (i+1)+'. **'+item.title+'** '+item.text).join('\n')); break
      case 'quiz': sections.push(block.question, block.choices[block.answer]+'。'+block.explanation); break
      case 'table': case 'chart': {
        const rows = block.type === 'chart' ? chartTable(block,values) : tableData(block,values)
        const lines = rows.map(row => '| '+row.map(x => x.replaceAll('|','\\|').replace(/\s+/g,' ')).join(' | ')+' |')
        lines.splice(1,0,'| '+rows[0].map(() => '---').join(' | ')+' |')
        sections.push(block.title,lines.join('\n'))
      }
    }
  }
  if (spec.sources.length) sections.push(spec.sources.map(id => '['+id+']').join(' '))
  return sections.filter(Boolean).join('\n\n')
}
