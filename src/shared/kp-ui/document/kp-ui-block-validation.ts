// A compiled block may arrive from another device, so it is checked in full before it is drawn.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiBinaryOperator,
  isKpUiLiteral,
  isKpUiSafeKey,
  isKpUiUnaryOperator,
  type KpUiExpression
} from '../expression/kp-ui-expression'
import type { KpUiTextPart } from '../expression/kp-ui-text-parts'
import { isKpUiTag, kpUiPropSpec, type KpUiTag } from './kp-ui-catalog'
import {
  isKpUiCellName,
  KP_UI_DEGRADED_REASONS,
  type KpUiBlock,
  type KpUiCell,
  type KpUiCellAlign,
  type KpUiCellPart,
  type KpUiElementNode,
  type KpUiElementType,
  type KpUiGridData,
  type KpUiNode,
  type KpUiProp,
  type KpUiStateCell,
  type KpUiTextNode
} from './kp-ui-document'
import { normalizeKpUiProp } from './kp-ui-props'

/** Thrown inside this file only; `parseKpUiBlock` turns it into null. */
class InvalidKpUiBlockError extends Error {}

function refuse(): never {
  throw new InvalidKpUiBlockError('Not a kp-ui block')
}

function list(value: unknown, limit: number): readonly unknown[] {
  return Array.isArray(value) && value.length <= limit ? value : refuse()
}

function fields(value: unknown): ReadonlyMap<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : refuse()
}

function text(value: unknown, limit: number = KP_UI_LIMITS.blockChars): string {
  return typeof value === 'string' && value.length <= limit ? value : refuse()
}

function key(value: unknown): string {
  const name = text(value, KP_UI_LIMITS.stringChars)
  return isKpUiSafeKey(name) ? name : refuse()
}

function cellName(value: unknown): string {
  return typeof value === 'string' && isKpUiCellName(value) ? value : refuse()
}

function parseExpression(value: unknown): KpUiExpression {
  let nodes = 0
  const read = (source: unknown, depth: number): KpUiExpression => {
    nodes += 1
    if (nodes > KP_UI_LIMITS.expressionNodes || depth > KP_UI_LIMITS.evaluationDepth) {
      return refuse()
    }
    const [kind, a, b, c] = list(source, 4)
    const next = depth + 1
    const readAll = (items: unknown): KpUiExpression[] =>
      list(items, KP_UI_LIMITS.expressionNodes).map((item) => read(item, next))
    switch (kind) {
      case 'lit':
        return isKpUiLiteral(a) ? ['lit', a] : refuse()
      case 'id':
        return ['id', text(a, KP_UI_LIMITS.expressionChars)]
      case 'arr':
        return ['arr', readAll(a)]
      case 'obj':
        return [
          'obj',
          list(a, KP_UI_LIMITS.expressionNodes).map((pair) => {
            const [name, item] = list(pair, 2)
            return [key(name), read(item, next)] as const
          })
        ]
      case 'un':
        return typeof a === 'string' && isKpUiUnaryOperator(a) ? ['un', a, read(b, next)] : refuse()
      case 'bin':
        return typeof a === 'string' && isKpUiBinaryOperator(a)
          ? ['bin', a, read(b, next), read(c, next)]
          : refuse()
      case 'cond':
        return ['cond', read(a, next), read(b, next), read(c, next)]
      case 'mem':
        return ['mem', read(a, next), key(b)]
      case 'idx':
        return ['idx', read(a, next), read(b, next)]
      case 'call':
        return ['call', text(a, KP_UI_LIMITS.expressionChars), readAll(b)]
      case 'fn':
        return ['fn', list(a, KP_UI_LIMITS.formulaParameters).map(cellName), read(b, next)]
      default:
        return refuse()
    }
  }
  return read(value, 0)
}

function parseProp(value: unknown): KpUiProp {
  return isKpUiLiteral(value) ? value : { $: parseExpression(fields(value).get('$')) }
}

function parseParts(value: unknown): KpUiTextPart[] {
  return list(value, KP_UI_LIMITS.blockChars).map((part) =>
    typeof part === 'string' ? text(part) : { $: parseExpression(fields(part).get('$')) }
  )
}

/** A cell's part: text, an expression, or a Badge or Meter with its props and its own text. */
function parseCellPart(value: unknown): KpUiCellPart {
  if (typeof value === 'string') {
    return text(value)
  }
  const part = fields(value)
  const el = part.get('el')
  if (el === undefined) {
    return { $: parseExpression(part.get('$')) }
  }
  if (el !== 'Badge' && el !== 'Meter') {
    return refuse()
  }
  const props = part.get('p')
  const parts = part.get('s')
  return {
    el,
    ...(props === undefined ? {} : { p: parseProps(el, props) }),
    ...(parts === undefined ? {} : { s: parseParts(parts) })
  }
}

function parseCell(value: unknown): KpUiCell {
  return typeof value === 'string'
    ? text(value)
    : list(value, KP_UI_LIMITS.blockChars).map(parseCellPart)
}

function parseAlign(value: unknown): KpUiCellAlign {
  return value === 'left' || value === 'center' || value === 'right' ? value : refuse()
}

function parseGrid(value: unknown): KpUiGridData {
  const grid = fields(value)
  const cells = (row: unknown): KpUiCell[] => list(row, KP_UI_LIMITS.arrayItems).map(parseCell)
  return {
    head: cells(grid.get('head')),
    align: list(grid.get('align'), KP_UI_LIMITS.arrayItems).map(parseAlign),
    rows: list(grid.get('rows'), KP_UI_LIMITS.tableRows).map(cells)
  }
}

function parseProps(tag: KpUiTag, value: unknown): Record<string, KpUiProp> {
  return Object.fromEntries(
    [...fields(value)].map(([name, source]) => {
      const spec = kpUiPropSpec(tag, name)
      const prop = spec ? normalizeKpUiProp(spec, parseProp(source)) : undefined
      return prop === undefined ? refuse() : [name, prop]
    })
  )
}

function parseType(value: unknown): KpUiElementType {
  const type = text(value, KP_UI_LIMITS.stringChars)
  return type === '#block' || type === '#group' || isKpUiTag(type) ? type : refuse()
}

class NodeReader {
  private elements = 0

  readElement(source: ReadonlyMap<string, unknown>, depth: number): KpUiElementNode {
    // The root and the tags without children each sit one level beyond the layout's own depth.
    if (++this.elements > KP_UI_LIMITS.nodesPerBlock + 1 || depth > KP_UI_LIMITS.depth + 1) {
      return refuse()
    }
    const type = parseType(source.get('t'))
    if ((type === '#block') !== (depth === 0)) {
      return refuse()
    }
    const props = source.get('p')
    const children = source.get('c')
    const grid = source.get('g')
    const reason = source.get('degraded')
    const degraded = KP_UI_DEGRADED_REASONS.find((known) => known === reason)
    if (reason !== undefined && !degraded) {
      return refuse()
    }
    return {
      id: text(source.get('id'), KP_UI_LIMITS.stringChars),
      t: type,
      ...(props !== undefined && isKpUiTag(type) ? { p: parseProps(type, props) } : {}),
      ...(children === undefined
        ? {}
        : {
            c: list(children, KP_UI_LIMITS.nodesPerBlock * 2 + 1).map((child) =>
              this.readNode(child, depth + 1)
            )
          }),
      ...(grid === undefined ? {} : { g: parseGrid(grid) }),
      ...(source.get('open') === true ? { open: true } : {}),
      ...(degraded ? { degraded } : {})
    }
  }

  private readNode(value: unknown, depth: number): KpUiNode {
    const source = fields(value)
    if (source.get('t') !== '#text') {
      return this.readElement(source, depth)
    }
    const node: KpUiTextNode = {
      id: text(source.get('id'), KP_UI_LIMITS.stringChars),
      t: '#text',
      x: text(source.get('x'))
    }
    const parts = source.get('s')
    return parts === undefined ? node : { ...node, s: parseParts(parts) }
  }
}

function parseStateCell(value: unknown): KpUiStateCell {
  const [name, kind, content] = list(value, 3)
  if (typeof name !== 'string' || !isKpUiCellName(name)) {
    return refuse()
  }
  if (kind === 'fx') {
    return [name, 'fx', parseExpression(content)]
  }
  return (kind === 'in' || kind === 'df') && isKpUiLiteral(content)
    ? [name, kind, content]
    : refuse()
}

/** A checked copy of a block, or null when any of it is not what the compiler could have made. */
export function parseKpUiBlock(value: unknown): KpUiBlock | null {
  try {
    const block = fields(value)
    return {
      root: new NodeReader().readElement(fields(block.get('root')), 0),
      state: list(block.get('state'), KP_UI_LIMITS.stateCells * 2).map(parseStateCell)
    }
  } catch (error) {
    if (error instanceof InvalidKpUiBlockError) {
      return null
    }
    throw error
  }
}
