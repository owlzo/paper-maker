import { Marked, type Token, type Tokens, type TokenizerThis } from 'marked'
import { htmlTableToRows } from './mineru.ts'
import { rowsTsv, type Sort } from './chatTable.ts'
import { parsePanel } from './generativeUI.ts'

export type Formula = {
  type: 'formula'
  raw: string
  text: string
  display: boolean
  incomplete?: boolean
}

const environment = /^\\begin\{((?:align(?:ed|at)?|equation|gather(?:ed)?|multline|split|cases|[bpBvV]?matrix|array|smallmatrix)\*?)\}/
const markers = [
  ['$$', '$$'], ['\\[', '\\]'], ['\\(', '\\)'], ['$', '$'],
] as const

// Recognize math before Markdown consumes the escapes, underscores and stars.
// A closing dollar in a price such as "$5 or $10" is not a math delimiter.
function formula(src: string, block = false): Formula | undefined {
  const env = block ? environment.exec(src) : null
  const pair = env ? [env[0], `\\end{${env[1]}}`] : markers.find(([left]) => src.startsWith(left))
  if (!pair) return
  const [left, right] = pair
  const display = !!env || left === '$$' || left === '\\['
  if (block && !display) return
  let end = left.length
  for (; end < src.length; end++) {
    if (!display && src[end] === '`') return
    if (src[end] === '\n' && (!display || src[end + 1] === '\n')) break
    if (src.startsWith(right, end)) {
      const text = src.slice(left.length, end)
      if (!text.trim() || (left === '$' && (/\d/.test(src[end + 1] || '') ||
          /^\d[\d.,]*(?:\s|$)/.test(text) && /\s$/.test(text)))) return
      const raw = src.slice(0, end + right.length)
      return { type: 'formula', raw, text: env ? raw : text.trim(), display }
    }
    if (src[end] === '\\') end++
  }
  if (block) {
    const raw = src.slice(0, end)
    return { type: 'formula', raw, text: raw, display, incomplete: true }
  }
}

// Unlike a plain split('|'), this preserves norms, conditional probabilities,
// absolute values, escaped pipes and code inside cells.
function splitCells(input: string): string[] {
  const line = input.trim()
  const cells: string[] = []
  let start = line.startsWith('|') ? 1 : 0
  for (let i = start; i < line.length; i++) {
    if (line[i] === '$' || line[i] === '\\') {
      const math = formula(line.slice(i))
      if (math) { i += math.raw.length - 1; continue }
      if (line[i] === '\\') { i++; continue }
    }
    if (line[i] === '`') {
      let j = i + 1
      while (line[j] === '`') j++
      const end = line.indexOf(line.slice(i, j), j)
      i = end === -1 ? j - 1 : end + j - i - 1
      continue
    }
    if (line[i] !== '|') continue
    cells.push(line.slice(start, i).trim())
    start = i + 1
  }
  if (start < line.length) cells.push(line.slice(start).trim())
  return cells
}

type Align = Tokens.TableCell['align']
function makeTable(ctx: TokenizerThis, raw: string, lines: string[][], align: Align[]): Tokens.Table {
  const row = (values: string[], header: boolean) => align.map((direction, i) => {
    const text = values[i] ?? ''
    return { text, tokens: ctx.lexer.inline(text), header, align: direction }
  })
  return { type: 'table', raw, align, header: row(lines[0], true), rows: lines.slice(1).map(line => row(line, false)) }
}

function table(this: TokenizerThis, src: string): Tokens.Table | undefined {
  const first = src.indexOf('\n')
  if (first < 0 || !src.slice(0, first).includes('|')) return
  const separator = /^[ \t|:-]+(?=\n|$)/.exec(src.slice(first + 1))?.[0]
  if (!separator?.includes('-')) return
  const rules = splitCells(separator)
  if (!rules.length || rules.some(s => !/^:?-+:?$/.test(s))) return
  const header = splitCells(src.slice(0, first))
  if (rules.length !== header.length || header.length > 128) return
  const align: Align[] = rules.map(s => s.startsWith(':')
    ? s.endsWith(':') ? 'center' : 'left'
    : s.endsWith(':') ? 'right' : null)
  const lines = [header]
  let end = first + 1 + separator.length
  while (end < src.length && lines.length * header.length < 10000) {
    const next = src.indexOf('\n', end + 1)
    const line = src.slice(end + 1, next < 0 ? src.length : next)
    if (!line.includes('|') || /^\s*(?:#{1,6} |[-+*] |>|```|\$\$|\\\[)/.test(line)) break
    const cells = splitCells(line)
    if (cells.length > header.length) break
    lines.push(cells)
    end = next < 0 ? src.length : next
  }
  return makeTable(this, src.slice(0, end), lines, align)
}

// Only use Marked as a lexer. Model output is never passed to an HTML renderer.
const lexer = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: { table },
  extensions: [
    {
      name: 'displayMath', level: 'block',
      start(src) {
        const match = /\n(?= {0,3}(?:\$\$|\\\[|\\begin\{))/.exec(src)
        if (match) return match.index + 1
      },
      tokenizer(src) {
        const spaces = src.match(/^ {0,3}/)?.[0] || ''
        const math = formula(src.slice(spaces.length), true)
        if (!math) return
        return { ...math, raw: spaces + math.raw }
      },
    },
    {
      name: 'academicInline', level: 'inline',
      start(src) { return src.search(/\$|\\[([]|\[B\d|<su[pb]>/) },
      tokenizer(src) {
        const math = formula(src)
        if (math) return math
        const ref = /^\[(B\d+(?:\s*[,，、]\s*B\d+)*)\](?!\()/.exec(src)
        if (ref) return { type: 'citation', raw: ref[0], ids: ref[1].split(/\s*[,，、]\s*/) }
        const script = /^<(sup|sub)>([^<>\n]+)<\/\1>/.exec(src)
        if (script) return { type: script[1], raw: script[0], text: script[2] }
        // Preserve an opening delimiter if a stream ends mid-formula.
        if (src.startsWith('\\(') || src.startsWith('\\[')) {
          return { type: 'text', raw: src.slice(0, 2), text: src.slice(0, 2) }
        }
      },
    },
    {
      name: 'plainHtmlTable', level: 'block',
      tokenizer(src) {
        if (!/^ {0,3}<table\b/i.test(src)) return
        const raw = /^ {0,3}<table\b[^>]*>[\s\S]*?<\/table>/i.exec(src)?.[0]
        if (!raw || raw.length > 50000 || (raw.match(/<tr\b/gi)?.length ?? 0) > 250) return
        const rows = htmlTableToRows(raw)
        if (rows.length && rows[0].length <= 128) {
          return makeTable(this, raw, rows, rows[0].map(() => null))
        }
      },
    },
  ],
})

export function chatTokens(markdown: string): Token[] {
  try { return lexer.lexer(markdown) }
  catch { return [{ type: 'literal', raw: markdown, text: markdown }] }
}

// Some chat providers wrap an otherwise correct response in a JSON fence
// or return a bare JSON object. Require an explicit version in those cases.
// Only assistant replies opt in. Nested code, quoted data and PDFs stay inert.
export function replyTokens(markdown:string, panels:boolean):Token[] {
  if (!panels) return chatTokens(markdown)
  if (/^\s*\{/.test(markdown) && parsePanel(markdown,true)) {
    return [{ type:'code', lang:'paper-ui', raw:markdown, text:markdown }]
  }
  const tokens = chatTokens(markdown)
  for (const t of tokens) {
    if (t.type !== 'code') continue
    const lang = t.lang?.trim().toLowerCase()
    if ((lang === 'json' || !lang) && parsePanel(t.text,true)) t.lang = 'paper-ui'
  }
  return tokens
}

export function fencedFormula(block: Tokens.Code): Formula | undefined {
  const lang = block.lang?.toLowerCase().trim()
  if (!lang || !['math','katex','mathjax','tex','latex'].includes(lang)) return
  const value = block.text.trim()
  const wrapped = formula(value, true) ?? formula(value)
  if (wrapped && wrapped.raw === value && !wrapped.incomplete) return { ...wrapped, display: true }
  if ((lang === 'tex' || lang === 'latex') && /\\(?:documentclass|usepackage|begin\{(?:document|table|figure|tabular)|section|caption)\b/.test(value)) return
  return { type: 'formula', display: true, raw: block.raw, text: value }
}

const entities: Record<string,string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
export function plainText(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (raw, name: string) => {
    if (name[0] !== '#') return entities[name]
    const n = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : raw
  })
}

function cellText(tokens: Token[]): string {
  return tokens.map(t => {
    if ('tokens' in t && t.tokens) return cellText(t.tokens)
    if (t.type === 'br' || /^<br\s*\/?>$/i.test(t.raw)) return ' '
    if (t.type === 'text') return plainText(t.text)
    if (t.type === 'codespan' || t.type === 'escape' || t.type === 'sub' || t.type === 'sup') return t.text
    return t.raw
  }).join('')
}

export function tableCells(table: Tokens.Table) {
  return [table.header,...table.rows].map(row => row.map(cell => cellText(cell.tokens)))
}
export function tableTsv(table: Tokens.Table, order?:Sort): string {
  return rowsTsv(tableCells(table),order)
}
