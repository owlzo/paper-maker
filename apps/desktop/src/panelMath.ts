// Small numeric grammar for the input controls in a generated answer. Only
// numbers, declared slider values and these pure functions can be evaluated.
export type Values = Record<string, number>
export type Quantity = (values: Values) => number
const unary = new Map<string, (x: number) => number>([
  ['sqrt', Math.sqrt], ['exp', Math.exp], ['log', Math.log], ['abs', Math.abs],
  ['sin', Math.sin], ['cos', Math.cos], ['log2', Math.log2], ['log10', Math.log10],
])
const binary = new Map<string, (x: number, y: number) => number>([
  ['min', Math.min], ['max', Math.max], ['pow', Math.pow],
])
const literal = /^\d*\.?\d+(?:e[-+]?\d+)?$/i
const precedence = new Map([['+',1], ['-',1], ['*',2], ['/',2], ['^',4]])

export function quantity(input: unknown, variables: Set<string>): Quantity {
  if (typeof input === 'number' && Number.isFinite(input)) return () => input
  if (typeof input !== 'string' || input.length > 180) throw Error('参数表达式无效')
  const tokens = input.replaceAll('**','^').match(/\d*\.?\d+(?:e[-+]?\d+)?|[a-z][\w]*|\S/gi) || []
  if (tokens.length > 96) throw Error('参数表达式过长')
  let index = 0
  function take(expected: string) {
    if (tokens[index++] !== expected) throw Error('表达式缺少分隔符')
  }
  function expression(min = 0): Quantity {
    const name = tokens[index++]
    let result: Quantity
    if (name === '(') {
      result = expression()
      take(')')
    } else if (name === '-' || name === '+') {
      const x = expression(3)
      result = name === '-' ? v => -x(v) : x
    } else if (literal.test(name) && Number.isFinite(Number(name))) {
      const number = Number(name)
      result = () => number
    } else if (variables.has(name)) {
      result = v => v[name]
    } else if (name === 'pi') result = () => Math.PI
    else if (unary.has(name)) {
      take('(')
      const fn = unary.get(name)!
      const x = expression()
      take(')')
      result = v => fn(x(v))
    } else if (binary.has(name)) {
      take('(')
      const fn = binary.get(name)!
      const x = expression()
      take(',')
      const y = expression()
      take(')')
      result = v => fn(x(v), y(v))
    } else throw Error('不支持的参数或运算')
    for (;;) {
      const op = tokens[index]
      const rank = precedence.get(op)
      if (!rank || rank < min) return result
      index++
      const left = result
      const right = expression(op === '^' ? rank : rank + 1)
      switch (op) {
        case '+': result = v => left(v) + right(v); break
        case '-': result = v => left(v) - right(v); break
        case '*': result = v => left(v) * right(v); break
        case '/': result = v => left(v) / right(v); break
        case '^': result = v => left(v) ** right(v); break
      }
    }
  }
  const evaluate = expression()
  if (index !== tokens.length) throw Error('表达式中有多余内容')
  return v => {
    const value = evaluate(v)
    return Number.isFinite(value) ? value : NaN
  }
}

export function softmaxPercent(values: number[]) {
  const max = Math.max(...values)
  const weights = values.map(x => Math.exp(x - max))
  const total = weights.reduce((a,b) => a+b,0)
  return weights.map(x => x / total * 100)
}

export function formatValue(value: number, unit = '') {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  const text = abs >= 1e7 || abs > 0 && abs < .001
    ? value.toExponential(2)
    : String(Number(value.toFixed(unit === '%' ? 2 : 4)))
  return text + unit
}
