import { isKpUiList, isKpUiRecord, type KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { printKpUiValue, type KpUiValueWords } from '../expression/kp-ui-text-parts'
import { kpUiChildElements, type KpUiElementNode } from './kp-ui-document'
import { isKpUiHidden, readKpUiProp, readKpUiText } from './kp-ui-props'

export type KpUiChoice = {
  readonly value: string
  readonly label: string
  readonly hint: string | null
  readonly badge: string | null
}

/** One entry of `options={[…]}`: a plain value, or a record with a label. */
function listedChoice(option: KpUiValue, words?: KpUiValueWords): KpUiChoice[] {
  const print = (value: KpUiValue | undefined): string | null =>
    value === null || value === undefined ? null : printKpUiValue(value, words)
  if (!isKpUiRecord(option)) {
    const label = print(option)
    return label === null ? [] : [{ value: label, label, hint: null, badge: null }]
  }
  // The value is compared as it is written, so 9.81 stays `9.81`.
  const value = option.value ?? option.id ?? option.label ?? null
  return value === null || typeof value === 'object'
    ? []
    : [
        {
          value: String(value),
          label: print(option.label) ?? String(value),
          hint: print(option.hint),
          badge: print(option.badge)
        }
      ]
}

/** A group's choices: `options="a:Label A,b"` first, then its Choice children. */
export function readKpUiChoices(
  node: KpUiElementNode,
  scope: KpUiScope,
  words?: KpUiValueWords
): KpUiChoice[] {
  const options = readKpUiProp(node, 'options', scope)
  const listed = isKpUiList(options) ? options.flatMap((option) => listedChoice(option, words)) : []
  const compact = (typeof options === 'string' ? options : '')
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
  return [...listed, ...compact, ...written].filter(({ value }) => {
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
