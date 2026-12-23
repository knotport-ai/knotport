import { isKpUiList, type KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-expression-evaluator'
import type { KpUiValueWords } from '../expression/kp-ui-text-parts'
import { kpUiChildElements, type KpUiElementNode } from './kp-ui-document'
import { isKpUiHidden, readKpUiText } from './kp-ui-props'

export type KpUiChoice = {
  readonly value: string
  readonly label: string
  readonly hint: string | null
  readonly badge: string | null
}

/** A group's choices: `options="a:Label A,b"` first, then its Choice children. */
export function readKpUiChoices(
  node: KpUiElementNode,
  scope: KpUiScope,
  words?: KpUiValueWords
): KpUiChoice[] {
  const compact = (readKpUiText(node, 'options', scope) ?? '')
    .split(',')
    .map((option) => option.trim())
    .filter(Boolean)
    .map((option) => {
      const [value = '', ...label] = option.split(':')
      return { value: value.trim(), label: label.join(':').trim() || value.trim() }
    })
    .map((option): KpUiChoice => ({ ...option, hint: null, badge: null }))
  const written = kpUiChildElements(node, 'Choice')
    .filter((child) => !isKpUiHidden(child, scope))
    .map((child): KpUiChoice => {
      const label = readKpUiText(child, 'label', scope, words)
      const value = readKpUiText(child, 'value', scope) ?? label ?? ''
      return {
        value,
        label: label ?? value,
        hint: readKpUiText(child, 'hint', scope, words),
        badge: readKpUiText(child, 'badge', scope, words)
      }
    })
  const seen = new Set<string>()
  return [...compact, ...written].filter(({ value }) => {
    const fresh = value !== '' && !seen.has(value)
    seen.add(value)
    return fresh
  })
}

/** The values a cell has picked. A group of several also reads the text `a,b`. */
export function pickedKpUiChoices(value: KpUiValue, multiple: boolean): readonly string[] {
  if (isKpUiList(value)) {
    return value.map(String)
  }
  if (value === null || typeof value === 'object' || value === '') {
    return []
  }
  return multiple
    ? String(value)
        .split(',')
        .map((part) => part.trim())
    : [String(value)]
}
