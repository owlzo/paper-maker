export const MIN_ROWS = 2 // One header row and at least one data row.
export const MAX_ROWS = 18
export const MAX_COLUMNS = 8
export const CELL_LIMIT = 500

export type TableLines = 'three' | 'grid' | 'rule'
export type TableAlign = 'left' | 'center'
export interface TableStyle {
  lines: TableLines
  outer: number   // outer rule weight in pt
  inner: number   // inner/header rule weight in pt
  align: TableAlign
  headerBold: boolean
}

export const tableLineModes: { value: TableLines; label: string; detail: string }[] = [
  { value: 'three', label: '三线表', detail: '上下框线与表头线，无竖线' },
  { value: 'grid', label: '全框线', detail: '每个单元格带横竖线' },
  { value: 'rule', label: '仅横线', detail: '行间横线，无竖线' },
]
export const defaultTableStyle: TableStyle = {
  lines: 'three', outer: 1.0, inner: 0.5, align: 'center', headerBold: true,
}

function inRange(value: unknown, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function isTableStyle(value: unknown): value is TableStyle {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const s = value as Record<string, unknown>
  return (s.lines === 'three' || s.lines === 'grid' || s.lines === 'rule')
    && inRange(s.outer, 0.25, 2.5) && inRange(s.inner, 0, 1.5)
    && (s.align === 'left' || s.align === 'center')
    && typeof s.headerBold === 'boolean'
}

// Tables saved before visual styles keep the original three-line look.
export function tableStyleOf(value: unknown): TableStyle {
  return isTableStyle(value) ? { ...value } : { ...defaultTableStyle }
}

// Snap to 0.25 pt so sliders, typography and LaTeX agree on the same number.
export function tableWeight(value: number, min: number, max: number) {
  return Math.round(Math.min(max, Math.max(min, value)) * 4) / 4
}

// Keep the saved representation identical to the single-line grid inputs.
export function isCell(value: unknown): value is string {
  return typeof value === 'string' && value.length <= CELL_LIMIT && !/[\x00-\x1f\x7f]/.test(value)
}

export function isTable(value: unknown): value is string[][] {
  if (!Array.isArray(value) || value.length < MIN_ROWS || value.length > MAX_ROWS) return false
  const columns = Array.isArray(value[0]) ? value[0].length : 0
  if (!columns || columns > MAX_COLUMNS) return false
  // for...of also visits holes in sparse arrays.
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== columns) return false
    for (const cell of row) if (!isCell(cell)) return false
  }
  return true
}

export function resizeTable(cells: string[][], rows: number, columns: number): string[][] {
  if (!Number.isInteger(rows) || rows < MIN_ROWS || rows > MAX_ROWS ||
      !Number.isInteger(columns) || columns < 1 || columns > MAX_COLUMNS) {
    throw Error(`表格需要 ${MIN_ROWS}–${MAX_ROWS} 行，1–${MAX_COLUMNS} 列`)
  }
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: columns }, (_, c) => cells[r]?.[c] ?? ''))
}

// Excel quotes cells containing tabs, newlines and double quotes. Quoted
// line breaks become spaces so the input, preview and export all agree.
function parseClipboard(text: string): string[][] {
  const tooLarge = `最多可粘贴 ${MAX_ROWS} 行、${MAX_COLUMNS} 列`
  if (text.length > MAX_ROWS * MAX_COLUMNS * (2 * CELL_LIMIT + 5)) throw Error(tooLarge)
  const input = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  const rows: string[][] = [[]]
  let value = ''
  let quoted = false
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i]
    if (quoted) {
      if (ch === undefined) throw Error('粘贴数据的引号未闭合，请重新复制表格')
      if (ch === '"' && input[i + 1] === '"') { value += '"'; i++ }
      else if (ch === '"' && (i + 1 === input.length || /[\t\n]/.test(input[i + 1]))) quoted = false
      else value += ch === '\n' || ch === '\t' ? ' ' : ch
    } else if (ch === '"' && !value) {
      quoted = true
    } else if (ch === '\t' || ch === '\n' || ch === undefined) {
      if (!isCell(value)) throw Error(`请检查单元格内容，每格最多 ${CELL_LIMIT} 个字符`)
      const row = rows[rows.length - 1]
      if (row.length >= MAX_COLUMNS) throw Error(tooLarge)
      row.push(value)
      if (ch === '\n') {
        if (rows.length >= MAX_ROWS) throw Error(tooLarge)
        rows.push([])
      }
      value = ''
    } else value += ch
  }
  return rows
}

export function pasteTable(cells: string[][], text: string, row: number, column: number) {
  const block = parseClipboard(text)
  const height = row + block.length
  const width = column + Math.max(...block.map(line => line.length))
  if (height > MAX_ROWS || width > MAX_COLUMNS || row < 0 || column < 0 ||
      !Number.isInteger(row) || !Number.isInteger(column)) {
    throw Error(`从此处粘贴会超出 ${MAX_ROWS} 行、${MAX_COLUMNS} 列，请缩小选区或更换起点`)
  }
  const next = resizeTable(cells, Math.max(cells.length, height), Math.max(cells[0].length, width))
  let overwritten = 0
  block.forEach((line, i) => line.forEach((value, j) => {
    const previous = next[row + i][column + j]
    if (previous && previous !== value) overwritten++
    next[row + i][column + j] = value
  }))
  return { cells: next, overwritten }
}
