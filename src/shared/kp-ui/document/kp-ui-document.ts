// KPIR: the tree a compiled block becomes. It is plain JSON, so a phone can draw it with native
// views and its own expression evaluator, without this compiler.
import type { KpUiExpression, KpUiLiteral } from '../expression/kp-ui-expression'
import type { KpUiTextPart } from '../expression/kp-ui-text-parts'
import type { KpUiTag } from './kp-ui-catalog'

export type KpUiProp = KpUiLiteral | { readonly $: KpUiExpression }

export const KP_UI_DEGRADED_REASONS = [
  'too-many-blocks',
  'size-limit',
  'node-limit',
  'depth-limit',
  'no-elements'
] as const
/** Why a block is shown as the Markdown it stands for rather than as controls. */
export type KpUiDegradedReason = (typeof KP_UI_DEGRADED_REASONS)[number]

/** A run of text. `s` is present when it holds expressions, and is then what to draw. */
export type KpUiTextNode = {
  readonly id: string
  readonly t: '#text'
  readonly x: string
  readonly s?: readonly KpUiTextPart[]
}

/** A Badge or a Meter written inside a table cell. Its text is `s`, as a text node's is. */
export type KpUiCellElement = {
  readonly el: 'Badge' | 'Meter'
  readonly p?: Readonly<Record<string, KpUiProp>>
  readonly s?: readonly KpUiTextPart[]
}
export type KpUiCellPart = KpUiTextPart | KpUiCellElement
/** A cell is its text, or its parts when it holds an expression, a Badge or a Meter. */
export type KpUiCell = string | readonly KpUiCellPart[]

export function isKpUiCellElement(part: KpUiCellPart): part is KpUiCellElement {
  return typeof part === 'object' && 'el' in part
}
export type KpUiCellAlign = 'left' | 'center' | 'right'

/** The Markdown table written inside a Table or a Chart. */
export type KpUiGridData = {
  readonly head: readonly KpUiCell[]
  readonly align: readonly KpUiCellAlign[]
  readonly rows: readonly (readonly KpUiCell[])[]
}

/** `#block` is the root; `#group` holds the children of a tag this version does not know. */
export type KpUiElementType = KpUiTag | '#block' | '#group'

export type KpUiElementNode = {
  /** The path of positions from the root. A stream only appends, so a node never changes its id. */
  readonly id: string
  readonly t: KpUiElementType
  readonly p?: Readonly<Record<string, KpUiProp>>
  readonly c?: readonly KpUiNode[]
  readonly g?: KpUiGridData
  /** Its closing tag has not arrived. */
  readonly open?: true
  readonly degraded?: KpUiDegradedReason
}

export type KpUiNode = KpUiTextNode | KpUiElementNode

/**
 * One state cell: `in` is a value the reader can change, `fx` a formula, and `df` a control's own
 * starting value, which any `in` or `fx` of the same name replaces.
 */
export type KpUiStateCell =
  | readonly [name: string, kind: 'in' | 'df', value: KpUiLiteral]
  | readonly [name: string, kind: 'fx', expression: KpUiExpression]

export type KpUiBlock = {
  readonly root: KpUiElementNode
  readonly state: readonly KpUiStateCell[]
}

const CELL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/

export function isKpUiCellName(name: string): boolean {
  return CELL_NAME.test(name)
}

export function isKpUiElement(node: KpUiNode): node is KpUiElementNode {
  return node.t !== '#text'
}

export function kpUiChildren(node: KpUiElementNode): readonly KpUiNode[] {
  return node.c ?? []
}

export function kpUiChildElements(node: KpUiElementNode, tag: KpUiTag): KpUiElementNode[] {
  return kpUiChildren(node)
    .filter(isKpUiElement)
    .filter((child) => child.t === tag)
}

/** The text written directly inside a node, exactly as written. */
export function kpUiSourceText(node: KpUiElementNode): string {
  return kpUiChildren(node)
    .map((child) => (child.t === '#text' ? child.x : ''))
    .join('')
}
