export type KpUiExpressionToken =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'mark'; value: string }

// Longest first, so `===` is never read as `==` and a stray `=`.
const MARKS = [
  '===',
  '!==',
  '**',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  ...'+-*/%<>!?:()[]{},.'
]
const NUMBER = /(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?\d+)?/iy
const NAME = /[A-Za-z_$][\w$]*/y
const SPACE = /\s+/y

function matchAt(pattern: RegExp, source: string, at: number): string | undefined {
  pattern.lastIndex = at
  return pattern.exec(source)?.[0]
}

/** The quoted string that starts at `at`, or null when its closing quote is missing. */
function readString(source: string, at: number): { value: string; end: number } | null {
  const quote = source[at]
  let value = ''
  for (let index = at + 1; index < source.length; index++) {
    const char = source[index]
    if (char === quote) {
      return { value, end: index + 1 }
    }
    if (char === '\n') {
      return null
    }
    if (char === '\\') {
      const escaped = source[++index]
      value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : (escaped ?? '')
      continue
    }
    value += char
  }
  return null
}

/** Null for anything outside the language, such as `=`, `;`, a template string or an arrow. */
export function tokenizeKpUiExpression(source: string): KpUiExpressionToken[] | null {
  const tokens: KpUiExpressionToken[] = []
  let at = 0
  while (at < source.length) {
    const space = matchAt(SPACE, source, at)
    if (space) {
      at += space.length
      continue
    }
    const number = matchAt(NUMBER, source, at)
    if (number) {
      const value = Number(number.replaceAll('_', ''))
      if (!Number.isFinite(value)) {
        return null
      }
      tokens.push({ kind: 'number', value })
      at += number.length
      continue
    }
    const name = matchAt(NAME, source, at)
    if (name) {
      tokens.push({ kind: 'name', value: name })
      at += name.length
      continue
    }
    if (source[at] === '"' || source[at] === "'") {
      const text = readString(source, at)
      if (!text) {
        return null
      }
      tokens.push({ kind: 'string', value: text.value })
      at = text.end
      continue
    }
    const start = at
    const mark = MARKS.find((candidate) => source.startsWith(candidate, start))
    if (!mark) {
      return null
    }
    tokens.push({ kind: 'mark', value: mark })
    at += mark.length
  }
  return tokens
}
