import { KP_UI_LIMITS } from '../kp-ui-limits'
import type { KpUiExpression, KpUiValue } from './kp-ui-expression'
import { evaluateKpUiExpression } from './kp-ui-expression-evaluator'
import type { KpUiScope } from './kp-ui-scope'
import { formatKpUiNumber, KP_UI_NOTHING } from './kp-ui-number-format'
import { parseKpUiExpression } from './kp-ui-expression-parser'

/** Text with its `{expressions}` already parsed, so a client needs no parser of its own. */
export type KpUiTextPart = string | { readonly $: KpUiExpression }

/** Words a value prints as; the host translates them. */
export type KpUiValueWords = { readonly yes: string; readonly no: string }

export const KP_UI_ENGLISH_VALUE_WORDS: KpUiValueWords = { yes: 'Yes', no: 'No' }

/**
 * Where the `{` at `start` is closed. `pending` means the text ended first; `literal` means this
 * brace opens no expression, however the text goes on.
 */
export function findKpUiBraceEnd(source: string, start: number): number | 'pending' | 'literal' {
  let quote: string | null = null
  let depth = 0
  const limit = start + KP_UI_LIMITS.expressionChars + 2
  for (let index = start; index < source.length; index++) {
    if (index >= limit) {
      return 'literal'
    }
    const char = source[index]
    if (quote !== null) {
      if (char === '\\') {
        index += 1
      } else if (char === '\n') {
        return 'literal'
      } else if (char === quote) {
        quote = null
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        return index
      }
    }
  }
  return 'pending'
}

/** Splits text at its `{expressions}`; `\\{` and `\\<` stand for the characters themselves. */
export function parseKpUiTextParts(source: string): KpUiTextPart[] {
  const parts: KpUiTextPart[] = []
  let text = ''
  let at = 0
  while (at < source.length) {
    if (source[at] === '\\' && (source[at + 1] === '{' || source[at + 1] === '<')) {
      text += source[at + 1]
      at += 2
      continue
    }
    const end = source[at] === '{' ? findKpUiBraceEnd(source, at) : 'literal'
    if (typeof end === 'string') {
      text += source[at]
      at += 1
      continue
    }
    const body = source.slice(at + 1, end)
    at = end + 1
    if (/^\s*\/\*/.test(body)) {
      continue
    }
    const expression = parseKpUiExpression(body)
    if (!expression) {
      text += KP_UI_NOTHING
      continue
    }
    if (text) {
      parts.push(text)
      text = ''
    }
    parts.push({ $: expression })
  }
  if (text) {
    parts.push(text)
  }
  return parts
}

export function printKpUiValue(
  value: KpUiValue,
  words: KpUiValueWords = KP_UI_ENGLISH_VALUE_WORDS
): string {
  if (typeof value === 'number') {
    return formatKpUiNumber(value)
  }
  if (typeof value === 'boolean') {
    return value ? words.yes : words.no
  }
  return typeof value === 'string' ? value : KP_UI_NOTHING
}

export function printKpUiTextPart(
  part: KpUiTextPart,
  scope: KpUiScope,
  words?: KpUiValueWords
): string {
  return typeof part === 'string'
    ? part
    : printKpUiValue(evaluateKpUiExpression(part.$, scope), words)
}
