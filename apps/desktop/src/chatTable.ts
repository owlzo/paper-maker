export type Sort = { column:number; descending:boolean }
const collator = new Intl.Collator(undefined,{ numeric:true, sensitivity:'base' })
const missing = /^(?:[-—–]|n\/a|na)?$/i

function numeric(text:string) {
  const value = text.trim().replace(/^(?:[$]|\\\()|(?:[$]|\\\))$/g,'').replace(/−/g,'-')
  const match = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[-+]?\d+)?|[+-]?\.\d+)\s*(%)?(?:\s*±\s*[\d.]+%?)?(\s*[a-zμ倍秒毫个]+)?$/i.exec(value)
  if (!match) return
  return { number:Number(match[1].replaceAll(',','')) / (match[2] ? 100 : 1), unit:match[3]?.trim() || '' }
}

export function numericColumn(values:string[]) {
  return values.length > 0 && values.every(v => missing.test(v.trim()) || numeric(v))
}

// Row 0 is the header. Sort indexes only, keeping the source order, rendered
// math tokens and copyable data associated even if a cell value changes.
export function rowOrder(rows:string[][], order?:Sort): number[] {
  const indices = rows.slice(1).map((_,i)=>i+1)
  if (!order || !rows[0]?.[order.column]) return indices
  const column = rows.map(row => (row[order.column] || '').trim())
  const numbers = column.map(numeric)
  return indices.sort((a,b) => {
    const x = column[a], y = column[b]
    if (missing.test(x) || missing.test(y)) return Number(missing.test(x)) - Number(missing.test(y))
    const ax = numbers[a], by = numbers[b]
    const cmp = ax && by && ax.unit === by.unit ? ax.number - by.number : collator.compare(x,y)
    return order.descending ? -cmp : cmp
  })
}

// Guard against spreadsheet formulas in model-provided cells while preserving
// signed numeric measurements. Copy the order currently visible to the reader.
export function rowsTsv(rows:string[][], order?:Sort) {
  return [0,...rowOrder(rows,order)].map(i => rows[i].map(cell => {
    const value = cell.replace(/[\r\n\t]+/g,' ').trim()
    if (/^[=+@-]/.test(value) && !/^[+-][\d.,]+(?:[eE][+-]?\d+)?%?$/.test(value)) return "'" + value
    return value
  }).join('\t')).join('\n')
}
