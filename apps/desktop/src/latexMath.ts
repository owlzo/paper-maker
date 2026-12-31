// Lightweight, zero-dependency LaTeX-to-MathML AST converter for safe native
// <math> rendering in Safari WebKit and Chromium WebView2 without innerHTML.
export interface MathNode {
  tag: 'mrow' | 'mi' | 'mn' | 'mo' | 'mtext' | 'mfrac' | 'msqrt' | 'msup' | 'msub' | 'msubsup' | 'mover' | 'munder' | 'munderover'
  text?: string
  attrs?: Record<string, string>
  children?: MathNode[]
}

const SYMBOLS: Record<string, [string, 'mi' | 'mo' | 'mtext']> = {
  alpha: ['α', 'mi'], beta: ['β', 'mi'], gamma: ['γ', 'mi'], delta: ['δ', 'mi'],
  epsilon: ['ϵ', 'mi'], varepsilon: ['ε', 'mi'], zeta: ['ζ', 'mi'], eta: ['η', 'mi'],
  theta: ['θ', 'mi'], vartheta: ['ϑ', 'mi'], iota: ['ι', 'mi'], kappa: ['κ', 'mi'],
  lambda: ['λ', 'mi'], mu: ['μ', 'mi'], nu: ['ν', 'mi'], xi: ['ξ', 'mi'],
  pi: ['π', 'mi'], varpi: ['ϖ', 'mi'], rho: ['ρ', 'mi'], varrho: ['ϱ', 'mi'],
  sigma: ['σ', 'mi'], varsigma: ['ς', 'mi'], tau: ['τ', 'mi'], upsilon: ['υ', 'mi'],
  phi: ['ϕ', 'mi'], varphi: ['φ', 'mi'], chi: ['χ', 'mi'], psi: ['ψ', 'mi'], omega: ['ω', 'mi'],
  Gamma: ['Γ', 'mi'], Delta: ['Δ', 'mi'], Theta: ['Θ', 'mi'], Lambda: ['Λ', 'mi'],
  Xi: ['Ξ', 'mi'], Pi: ['Π', 'mi'], Sigma: ['Σ', 'mi'], Upsilon: ['Υ', 'mi'],
  Phi: ['Φ', 'mi'], Psi: ['Ψ', 'mi'], Omega: ['Ω', 'mi'],
  infty: ['∞', 'mi'], partial: ['∂', 'mo'], nabla: ['∇', 'mo'], ell: ['ℓ', 'mi'],
  times: ['×', 'mo'], div: ['÷', 'mo'], pm: ['±', 'mo'], mp: ['∓', 'mo'],
  cdot: ['·', 'mo'], cdots: ['⋯', 'mo'], ldots: ['…', 'mo'], dots: ['…', 'mo'],
  leq: ['≤', 'mo'], le: ['≤', 'mo'], geq: ['≥', 'mo'], ge: ['≥', 'mo'],
  neq: ['≠', 'mo'], ne: ['≠', 'mo'], approx: ['≈', 'mo'], equiv: ['≡', 'mo'],
  sim: ['∼', 'mo'], simeq: ['≃', 'mo'], propto: ['∝', 'mo'], ll: ['≪', 'mo'], gg: ['≫', 'mo'],
  in: ['∈', 'mo'], notin: ['∉', 'mo'], subset: ['⊂', 'mo'], subseteq: ['⊆', 'mo'],
  supset: ['⊃', 'mo'], supseteq: ['⊇', 'mo'], cup: ['∪', 'mo'], cap: ['∩', 'mo'],
  emptyset: ['∅', 'mi'], varnothing: ['∅', 'mi'],
  forall: ['∀', 'mo'], exists: ['∃', 'mo'], neg: ['¬', 'mo'], land: ['∧', 'mo'], lor: ['∨', 'mo'],
  to: ['→', 'mo'], rightarrow: ['→', 'mo'], leftarrow: ['←', 'mo'], leftrightarrow: ['↔', 'mo'],
  Rightarrow: ['⇒', 'mo'], Leftarrow: ['⇐', 'mo'], Leftrightarrow: ['⇔', 'mo'],
  mapsto: ['↦', 'mo'], imp: ['⇒', 'mo'], iff: ['⇔', 'mo'],
  oplus: ['⊕', 'mo'], otimes: ['⊗', 'mo'], odot: ['⊙', 'mo'], circ: ['∘', 'mo'],
  star: ['⋆', 'mo'], ast: ['∗', 'mo'], dagger: ['†', 'mo'], perp: ['⊥', 'mo'], parallel: ['∥', 'mo'],
  angle: ['∠', 'mo'], triangle: ['△', 'mo'], langle: ['⟨', 'mo'], rangle: ['⟩', 'mo'],
  lfloor: ['⌊', 'mo'], rfloor: ['⌋', 'mo'], lceil: ['⌈', 'mo'], rceil: ['⌉', 'mo'],
  mid: ['|', 'mo'], Vert: ['‖', 'mo'], vert: ['|', 'mo'],
  sum: ['∑', 'mo'], prod: ['∏', 'mo'], coprod: ['∐', 'mo'], int: ['∫', 'mo'],
  iint: ['∬', 'mo'], iiint: ['∭', 'mo'], oint: ['∮', 'mo'],
  bigcup: ['⋃', 'mo'], bigcap: ['⋂', 'mo'], bigoplus: ['⨁', 'mo'], bigotimes: ['⨂', 'mo'],
  quad: ['\u2003', 'mtext'], qquad: ['\u2003\u2003', 'mtext'],
  ',': ['\u2009', 'mtext'], ';': ['\u2005', 'mtext'], ':': ['\u2004', 'mtext'], '!': ['', 'mtext'], ' ': [' ', 'mtext'],
  '%': ['%', 'mo'], '{': ['{', 'mo'], '}': ['}', 'mo'], '_': ['_', 'mo'], '&': ['&', 'mo'], '#': ['#', 'mo'], '$': ['$', 'mo'],
}

const BIG_OPS = new Set(['sum', 'prod', 'coprod', 'int', 'iint', 'iiint', 'oint', 'bigcup', 'bigcap', 'bigoplus', 'bigotimes'])
const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'exp', 'log', 'ln', 'lg', 'lim', 'limsup', 'liminf', 'sup', 'inf', 'max', 'min', 'arg', 'argmax', 'argmin',
  'det', 'dim', 'ker', 'hom', 'Pr', 'gcd', 'deg', 'softmax', 'ReLU', 'GELU', 'LayerNorm',
])
const ACCENTS: Record<string, string> = {
  hat: '^', widehat: '^', bar: '¯', overline: '¯', tilde: '~', widetilde: '~',
  vec: '→', dot: '˙', ddot: '¨',
}
const TEXT_STYLES: Record<string, string> = {
  mathrm: 'normal', text: 'normal', textrm: 'normal', operatorname: 'normal',
  mathbf: 'bold', bm: 'bold-italic', boldsymbol: 'bold-italic',
  mathit: 'italic', textit: 'italic',
  mathcal: 'script', mathbb: 'double-struck', mathtt: 'monospace', mathsf: 'sans-serif',
}

function flattenText(node: MathNode): string {
  if (node.text) return node.text
  return (node.children || []).map(flattenText).join('')
}

export function latexToMathML(latex: string, display = false): MathNode {
  const src = latex.trim().slice(0, 4096)
  let pos = 0

  function skipSpaces() {
    while (pos < src.length && /\s/.test(src[pos])) pos++
  }

  function readCommand(): string {
    pos++ // skip '\'
    if (pos >= src.length) return ''
    if (!/[a-zA-Z]/.test(src[pos])) return src[pos++]
    const start = pos
    while (pos < src.length && /[a-zA-Z]/.test(src[pos])) pos++
    return src.slice(start, pos)
  }

  function readRawGroup(): string {
    skipSpaces()
    if (pos >= src.length) return ''
    if (src[pos] !== '{') return src[pos++]
    pos++
    let depth = 1
    const start = pos
    while (pos < src.length && depth > 0) {
      if (src[pos] === '\\' && pos + 1 < src.length) { pos += 2; continue }
      if (src[pos] === '{') depth++
      else if (src[pos] === '}') depth--
      if (depth > 0) pos++
    }
    const out = src.slice(start, pos)
    if (pos < src.length && src[pos] === '}') pos++
    return out
  }

  function parseAtom(depth: number): MathNode | null {
    skipSpaces()
    if (pos >= src.length || depth > 24) return null
    const ch = src[pos]
    if (ch === '}') return null

    if (ch === '{') {
      pos++
      const inner = parseSequence(depth + 1, '}')
      if (pos < src.length && src[pos] === '}') pos++
      return inner
    }

    if (ch === '\\') {
      const cmd = readCommand()
      if (!cmd) return null
      if (cmd === 'left' || cmd === 'right' || cmd === 'big' || cmd === 'Big' || cmd === 'bigg' || cmd === 'Bigg' ||
        cmd === 'displaystyle' || cmd === 'textstyle' || cmd === 'limits' || cmd === 'nolimits') {
        if (cmd === 'left' || cmd === 'right') {
          skipSpaces()
          if (pos < src.length && src[pos] === '.') { pos++; return { tag: 'mrow', children: [] } }
          const delim = parseAtom(depth + 1)
          if (delim && delim.tag === 'mo') return { ...delim, attrs: { ...delim.attrs, stretchy: 'true' } }
          return delim
        }
        return parseAtom(depth + 1)
      }
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
        const num = parseAtom(depth + 1) || { tag: 'mrow', children: [] }
        const den = parseAtom(depth + 1) || { tag: 'mrow', children: [] }
        return { tag: 'mfrac', children: [num, den] }
      }
      if (cmd === 'sqrt') {
        skipSpaces()
        if (src[pos] === '[') {
          while (pos < src.length && src[pos] !== ']') pos++
          if (src[pos] === ']') pos++
        }
        const arg = parseAtom(depth + 1) || { tag: 'mrow', children: [] }
        return { tag: 'msqrt', children: [arg] }
      }
      if (Object.hasOwn(ACCENTS, cmd)) {
        const arg = parseAtom(depth + 1) || { tag: 'mrow', children: [] }
        return { tag: 'mover', attrs: { accent: 'true' }, children: [arg, { tag: 'mo', text: ACCENTS[cmd] }] }
      }
      if (cmd === 'underline') {
        const arg = parseAtom(depth + 1) || { tag: 'mrow', children: [] }
        return { tag: 'munder', attrs: { accentunder: 'true' }, children: [arg, { tag: 'mo', text: '_' }] }
      }
      if (Object.hasOwn(TEXT_STYLES, cmd)) {
        const raw = readRawGroup()
        return {
          tag: cmd === 'text' || cmd === 'textrm' ? 'mtext' : 'mi',
          attrs: { mathvariant: TEXT_STYLES[cmd] },
          text: raw.replace(/\\([%&_#{}])/g, '$1'),
        }
      }
      if (cmd === 'begin' || cmd === 'end') {
        readRawGroup()
        return { tag: 'mrow', children: [] }
      }
      if (cmd === '\\') return { tag: 'mtext', text: ' ' }
      if (FUNCTIONS.has(cmd)) return { tag: 'mi', attrs: { mathvariant: 'normal' }, text: cmd }
      if (Object.hasOwn(SYMBOLS, cmd)) {
        const [sym, tag] = SYMBOLS[cmd]
        const attrs = BIG_OPS.has(cmd) ? { largeop: 'true' } : undefined
        return { tag, text: sym, attrs }
      }
      return { tag: 'mi', attrs: { mathvariant: 'normal' }, text: cmd }
    }

    if (/[0-9]/.test(ch)) {
      const start = pos
      while (pos < src.length && /[0-9.]/.test(src[pos])) pos++
      return { tag: 'mn', text: src.slice(start, pos) }
    }
    if (/[a-zA-Z]/.test(ch)) {
      pos++
      return { tag: 'mi', text: ch }
    }
    pos++
    const stretchy = '()[]{}'.includes(ch) ? { stretchy: 'false' } : undefined
    return { tag: 'mo', text: ch === '-' ? '−' : ch, attrs: stretchy }
  }

  function parseSequence(depth: number, stopChar = ''): MathNode {
    const items: MathNode[] = []
    while (pos < src.length && items.length < 300) {
      skipSpaces()
      if (pos >= src.length) break
      if (stopChar && src[pos] === stopChar) break
      const base = parseAtom(depth)
      if (!base) { pos++; continue }

      let sub: MathNode | null = null
      let sup: MathNode | null = null
      for (let k = 0; k < 2; k++) {
        skipSpaces()
        if (src[pos] === '_' && !sub) {
          pos++
          sub = parseAtom(depth + 1)
        } else if (src[pos] === '^' && !sup) {
          pos++
          sup = parseAtom(depth + 1)
        } else if (src[pos] === "'") {
          let primes = ''
          while (src[pos] === "'") { primes += '′'; pos++ }
          sup = sup ? { tag: 'mrow', children: [sup, { tag: 'mo', text: primes }] } : { tag: 'mo', text: primes }
        } else break
      }

      const isUnderOver = display && base.attrs?.largeop === 'true' && base.text !== '∫' && base.text !== '∬'
      if (sub && sup) {
        items.push({ tag: isUnderOver ? 'munderover' : 'msubsup', children: [base, sub, sup] })
      } else if (sub) {
        items.push({ tag: isUnderOver ? 'munder' : 'msub', children: [base, sub] })
      } else if (sup) {
        items.push({ tag: isUnderOver ? 'mover' : 'msup', children: [base, sup] })
      } else {
        items.push(base)
      }
    }
    return items.length === 1 ? items[0] : { tag: 'mrow', children: items }
  }

  const root = parseSequence(0)
  return root.tag === 'mrow' ? root : { tag: 'mrow', children: [root] }
}

export function mathPlainPreview(latex: string): string {
  return flattenText(latexToMathML(latex))
}
