// A row alternates editable text slots and structures. Empty slots on either
// side of a structure let the user keep typing without changing its arguments.
export const structures = {
  frac: ['分数', 'ᵃ⁄ᵦ', '分子', '分母'],
  sqrt: ['根号', '√x', '被开方数'],
  sup: ['上标', 'x²', '底数', '上标'],
  sub: ['下标', 'xᵢ', '变量', '下标'],
  sum: ['求和', '∑', '下限', '上限'],
  prod: ['连乘', '∏', '下限', '上限'],
  int: ['积分', '∫', '下限', '上限'],
  group: ['括号', '( )', '表达式'],
} as const
export type Kind = keyof typeof structures
export type Structure = [Kind, ...Row[]]
export type Row = (string | Structure)[]

const greek: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', θ: 'theta',
  λ: 'lambda', μ: 'mu', π: 'pi', σ: 'sigma', τ: 'tau', φ: 'phi', ω: 'omega',
  Δ: 'Delta', Σ: 'Sigma', Ω: 'Omega',
}
const operators: Record<string, string> = {
  '×': 'times', '÷': 'div', '±': 'pm', '≠': 'neq', '≈': 'approx', '≤': 'leq',
  '≥': 'geq', '∞': 'infty', '·': 'cdot', '∈': 'in', '∂': 'partial', '∇': 'nabla', '→': 'to',
}
export const symbols = { 常用: ['+', '−', '=', ...Object.keys(operators)], 希腊字母: Object.keys(greek) }

const variable = /^[a-zA-Z]$/
const literal = /^[0-9+\-−*=<>/()[\],.:;!| ]$/
function allowed(c: string) {
  return variable.test(c) || literal.test(c) || Object.hasOwn(greek, c) || Object.hasOwn(operators, c)
}

// Both stored drafts and edits go through the same bounded grammar. Incomplete
// arguments may be previewed in the dialog, but cannot be inserted or exported.
export function parseEquation(value: unknown, editing = false): Row | null {
  if (typeof value !== 'string' || !value || value.length > 4096) return null
  let letters = 0
  let nodes = 0
  function valid(row: unknown, depth: number): row is Row {
    if (!Array.isArray(row) || !(row.length % 2) || depth > 8) return false
    return row.every((part, index) => {
      if (index % 2 === 0) {
        if (typeof part !== 'string' || (!editing && row.length === 1 && !part.trim())) return false
        letters += part.length
        return letters <= 320 && [...part].every(allowed)
      }
      if (!Array.isArray(part) || ++nodes > 40) return false
      const [kind, ...args] = part
      return typeof kind === 'string' && Object.hasOwn(structures, kind)
        && args.length === structures[kind as Kind].length - 2
        && args.every(arg => valid(arg, depth + 1))
    })
  }
  try {
    const row: unknown = JSON.parse(value)
    return valid(row, 0) ? row : null
  } catch {
    return null
  }
}

export function isEquation(value: unknown): boolean {
  return !!parseEquation(value)
}

export const exampleEquation = JSON.stringify([
  'A(Q,K,V)=softmax', ['group', [
    '', ['frac', ['Q', ['sup', ['K'], ['T']], ''], ['', ['sqrt', ['', ['sub', ['d'], ['k']], '']], '']], '',
  ]], 'V',
] satisfies Row)

// Use the same token boundaries for TeX and MathML. Everything outside the
// finite vocabulary above is rejected before this step.
export function tokens(text: string) {
  const parts = text.replaceAll('*', '×').replaceAll('-', '−').match(/softmax|ReLU|tanh|sin|cos|tan|exp|log|ln|max|min|\d+(?:\.\d+)?|[^ ]/gu) ?? []
  return parts.map(value => {
    if (/^\d/.test(value)) return { tag: 'mn', value, tex: value }
    if (value.length > 1) return { tag: 'mi', value, tex: '\\mathrm{' + value + '}' }
    const tag = variable.test(value) || Object.hasOwn(greek, value) ? 'mi' : 'mo'
    const command = greek[value] ?? operators[value]
    return { tag, value, tex: command ? '\\' + command + ' ' : value === '−' ? '-' : value }
  })
}

function texRow(row: Row): string {
  return row.map(part => {
    if (typeof part === 'string') return tokens(part).map(token => token.tex).join('')
    const [kind, ...args] = part
    const [a, b] = args.map(texRow)
    switch (kind) {
      case 'frac': return '\\frac{' + a + '}{' + b + '}'
      case 'sqrt': return '\\sqrt{' + a + '}'
      case 'sup': return '{' + a + '}^{' + b + '}'
      case 'sub': return '{' + a + '}_{' + b + '}'
      case 'group': return '\\left(' + a + '\\right)'
      default: return '\\' + kind + '_{' + a + '}^{' + b + '}'
    }
  }).join('')
}

export function equationTex(value: string): string {
  const row = parseEquation(value)
  if (!row) throw new Error('请检查公式，补全空白位置或移除不支持的字符。')
  return texRow(row).trimEnd()
}

const scripts = {
  sup: ['0123456789+-=()nTi', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿᵀⁱ'],
  sub: ['0123456789+-=()aehijklmnoprstuvx', '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ'],
}
function script(value: string, key: 'sup' | 'sub') {
  const [from, to] = scripts[key]
  if ([...value].every(c => from.includes(c))) return [...value].map(c => to[from.indexOf(c)]).join('')
  return (key === 'sup' ? '^' : '_') + '(' + value + ')'
}

function textRow(row: Row): string {
  return row.map(part => {
    if (typeof part === 'string') return part.replaceAll('*', '×')
    const [kind, ...args] = part
    const [a, b] = args.map(textRow)
    switch (kind) {
      case 'frac': return '(' + a + ')/(' + b + ')'
      case 'sqrt': return '√(' + a + ')'
      case 'sup': case 'sub': return a + script(b, kind)
      case 'group': return '(' + a + ')'
      default: return structures[kind][1] + script(a, 'sub') + script(b, 'sup')
    }
  }).join('')
}

export function equationText(value: string): string {
  const row = parseEquation(value)
  return row ? textRow(row) : ''
}
