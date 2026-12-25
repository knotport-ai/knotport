// The Markdown the newer controls, places and table cells stand for, beside kp-ui-markdown.
import { isKpUiList, type KpUiValue } from '../expression/kp-ui-expression'
import { KP_UI_FUNCTIONS } from '../expression/kp-ui-expression-functions'
import type { KpUiScope } from '../expression/kp-ui-scope'
import {
  printKpUiValue,
  type KpUiTextPart,
  type KpUiValueWords
} from '../expression/kp-ui-text-parts'
import { readKpUiChoices } from './kp-ui-choices'
import { isKpUiCellElement, type KpUiCell, type KpUiElementNode } from './kp-ui-document'
import { readKpUiPlaces } from './kp-ui-places'
import { kpUiBoundCell, readKpUiFinite, readKpUiProp } from './kp-ui-props'

type Print = {
  readonly scope: KpUiScope
  readonly words: KpUiValueWords
  /** The prop as text that brings no Markdown of its own. */
  readonly prop: (node: KpUiElementNode, name: string) => string | null
}

function bound(node: KpUiElementNode, scope: KpUiScope): KpUiValue {
  const cell = kpUiBoundCell(node)
  return cell === null ? null : scope.get(cell)
}

/** Whether a Checkbox shows as ticked: its `checked`, or its cell, or its value in the cell's list. */
export function isKpUiChecked(node: KpUiElementNode, scope: KpUiScope): boolean {
  if (node.p?.checked !== undefined) {
    return Boolean(readKpUiProp(node, 'checked', scope))
  }
  const value = bound(node, scope)
  if (node.p?.value !== undefined) {
    return isKpUiList(value) && value.includes(readKpUiProp(node, 'value', scope))
  }
  return value === true
}

function label(node: KpUiElementNode, { prop }: Print): string {
  return prop(node, 'label') ?? kpUiBoundCell(node) ?? ''
}

export function kpUiControlToMarkdown(node: KpUiElementNode, print: Print): string | null {
  const { scope, words, prop } = print
  switch (node.t) {
    case 'Checkbox':
      return `- [${isKpUiChecked(node, scope) ? 'x' : ' '}] ${label(node, print)}`
    case 'Input': {
      const value = bound(node, scope)
      const unit = prop(node, 'unit')
      const shown = value === null || value === '' ? '____' : printKpUiValue(value, words)
      return `- ${label(node, print)}: ${shown}${unit ? ` ${unit}` : ''}`
    }
    case 'Select': {
      const value = bound(node, scope)
      const picked = readKpUiChoices(node, scope, words).find(
        (choice) => value !== null && choice.value === String(value)
      )
      return `- ${label(node, print)}: ${picked?.label ?? '\u2014'}`
    }
    case 'Timer': {
      const seconds = readKpUiFinite(node, 'seconds', scope)
      const clock = KP_UI_FUNCTIONS.get('duration')?.([seconds ?? 0, 'clock'])
      return `- ${prop(node, 'label') ?? ''} ${typeof clock === 'string' ? clock : ''}`.trim()
    }
    case 'SearchImage': {
      const text = prop(node, 'alt') ?? prop(node, 'query')
      return text ? `_${text.replaceAll('_', ' ')}_` : ''
    }
    case 'Map':
      return readKpUiPlaces(node, scope)
        .map((place, index) => `${index + 1}. ${place.label || place.id}`)
        .join('\n')
    case 'MapMarker':
      return ''
    default:
      return null
  }
}

/** A table cell as Markdown text: a Badge as code, a Meter as its value of its maximum. */
export function kpUiCellToMarkdownParts(cell: KpUiCell, scope: KpUiScope): KpUiTextPart[] {
  if (typeof cell === 'string') {
    return [cell]
  }
  return cell.flatMap((part): KpUiTextPart[] => {
    if (!isKpUiCellElement(part)) {
      return [part]
    }
    if (part.el === 'Badge') {
      return ['`', ...(part.s ?? []), '`']
    }
    const node: KpUiElementNode = { id: '', t: 'Meter', ...(part.p ? { p: part.p } : {}) }
    const value = readKpUiFinite(node, 'value', scope) ?? 0
    return [`${printKpUiValue(value)}/${printKpUiValue(readKpUiFinite(node, 'max', scope) ?? 100)}`]
  })
}
