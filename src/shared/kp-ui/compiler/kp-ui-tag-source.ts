// Reads one start tag. Nothing here throws: what cannot be read is skipped and the rest is kept.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { isKpUiLiteral, readsKpUiState, type KpUiExpression } from '../expression/kp-ui-expression'
import { evaluateKpUiExpression } from '../expression/kp-ui-expression-evaluator'
import { KP_UI_FUNCTIONS } from '../expression/kp-ui-expression-functions'
import { isKpUiListFunction } from '../expression/kp-ui-list-functions'
import { EMPTY_KP_UI_SCOPE } from '../expression/kp-ui-scope'
import { parseKpUiExpression } from '../expression/kp-ui-expression-parser'
import { findKpUiBraceEnd } from '../expression/kp-ui-text-parts'
import type { KpUiProp } from '../document/kp-ui-document'

export type KpUiTagEnd =
  /** `next` is where scanning goes on; a tag cut short by the next one ends just before it. */
  { end: number; next: number } | 'pending' | 'literal'

/** Where the tag that opens at `start` ends. Quotes and braces may hold a `>`. */
export function findKpUiTagEnd(source: string, start: number): KpUiTagEnd {
  let quote: string | null = null
  let braces = 0
  const limit = start + KP_UI_LIMITS.tagChars
  for (let index = start + 1; index < source.length; index++) {
    if (index >= limit) {
      return 'literal'
    }
    const char = source[index]
    if (quote !== null) {
      if (char === '\\' && braces > 0) {
        index += 1
      } else if (char === quote) {
        quote = null
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
    } else if (char === '{') {
      braces += 1
    } else if (char === '}') {
      braces = Math.max(0, braces - 1)
    } else if (braces === 0 && char === '>') {
      return { end: index, next: index + 1 }
    } else if (braces === 0 && char === '<') {
      const after = source[index + 1]
      if (after === undefined) {
        return 'pending'
      }
      if (/[A-Za-z/]/.test(after)) {
        return { end: index, next: index }
      }
    }
  }
  return 'pending'
}

function bareWord(word: string): KpUiProp {
  if (word === 'true' || word === 'false') {
    return word === 'true'
  }
  const number = Number(word)
  return word !== '' && Number.isFinite(number) ? number : word
}

/** Whether it calls a name no built-in function has, which only one of the block's formulas can. */
function callsFormula(expression: KpUiExpression): boolean {
  switch (expression[0]) {
    case 'lit':
    case 'id':
      return false
    case 'arr':
      return expression[1].some(callsFormula)
    case 'obj':
      return expression[1].some(([, value]) => callsFormula(value))
    case 'un':
      return callsFormula(expression[2])
    case 'bin':
      return callsFormula(expression[2]) || callsFormula(expression[3])
    case 'cond':
      return (
        callsFormula(expression[1]) || callsFormula(expression[2]) || callsFormula(expression[3])
      )
    case 'mem':
      return callsFormula(expression[1])
    case 'idx':
      return callsFormula(expression[1]) || callsFormula(expression[2])
    case 'call': {
      const [, name, args] = expression
      const builtIn = name === 'if' || KP_UI_FUNCTIONS.has(name) || isKpUiListFunction(name)
      return !builtIn || args.some(callsFormula)
    }
    case 'fn':
      return callsFormula(expression[2])
  }
}

function expressionProp(source: string): KpUiProp | undefined {
  const expression = parseKpUiExpression(source)
  if (!expression) {
    return undefined
  }
  // Worked out now only when nothing in it can change: no cell is read and no formula is called.
  if (!readsKpUiState(expression) && !callsFormula(expression)) {
    const value = evaluateKpUiExpression(expression, EMPTY_KP_UI_SCOPE)
    // No value here may only mean that it calls one of the block's own formulas.
    if (isKpUiLiteral(value) && (value !== null || expression[0] === 'lit')) {
      return value
    }
  }
  return { $: expression }
}

const ATTRIBUTE_NAME = /[A-Za-z_][\w:-]*/y
const BARE_WORD = /[^\s]*/y

/** The attributes in a tag's source, in order. One whose value cannot be read is undefined. */
export function parseKpUiAttributes(source: string): [name: string, KpUiProp | undefined][] {
  const attributes: [string, KpUiProp | undefined][] = []
  let at = 0
  while (at < source.length) {
    ATTRIBUTE_NAME.lastIndex = at
    const name = ATTRIBUTE_NAME.exec(source)?.[0]
    if (!name) {
      at += 1
      continue
    }
    at += name.length
    const equals = /^\s*=\s*/.exec(source.slice(at, at + 16))?.[0]
    if (!equals) {
      attributes.push([name, true])
      continue
    }
    at += equals.length
    const opener = source[at]
    if (opener === '"' || opener === "'") {
      const close = source.indexOf(opener, at + 1)
      const end = close === -1 ? source.length : close
      attributes.push([name, source.slice(at + 1, end)])
      at = end + 1
    } else if (opener === '{') {
      const close = findKpUiBraceEnd(source, at)
      const end = typeof close === 'number' ? close : source.length
      attributes.push([name, expressionProp(source.slice(at + 1, end))])
      at = end + 1
    } else {
      BARE_WORD.lastIndex = at
      const word = BARE_WORD.exec(source)?.[0] ?? ''
      attributes.push([name, bareWord(word)])
      at += word.length
    }
  }
  return attributes
}
