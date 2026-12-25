// A table cell may hold a Badge or a Meter among its words, as `| Build | <Badge tone="success">ok</Badge> |`.
// Nothing else is read as a tag there: any other `<` stays text.
import { findKpUiBraceEnd, parseKpUiTextParts } from '../expression/kp-ui-text-parts'
import { kpUiPropSpec, resolveKpUiTag } from '../document/kp-ui-catalog'
import type { KpUiCell, KpUiCellElement, KpUiCellPart, KpUiProp } from '../document/kp-ui-document'
import { normalizeKpUiProp } from '../document/kp-ui-props'
import { findKpUiTagEnd, parseKpUiAttributes } from './kp-ui-tag-source'

type Read = { readonly part: KpUiCellElement; readonly next: number }

function keptProps(tag: 'Badge' | 'Meter', body: string): Record<string, KpUiProp> {
  const kept: Record<string, KpUiProp> = {}
  for (const [name, prop] of parseKpUiAttributes(body)) {
    const spec = kpUiPropSpec(tag, name)
    const value = spec && prop !== undefined ? normalizeKpUiProp(spec, prop) : undefined
    if (value !== undefined) {
      kept[name] = value
    }
  }
  return kept
}

function readElementAt(source: string, at: number): Read | null {
  const name = /^<([A-Za-z][A-Za-z0-9]*)/.exec(source.slice(at, at + 24))?.[1]
  const tag = name ? resolveKpUiTag(name)?.[0] : undefined
  if (!name || (tag !== 'Badge' && tag !== 'Meter')) {
    return null
  }
  const end = findKpUiTagEnd(source, at)
  if (typeof end === 'string') {
    return null
  }
  const body = source.slice(at + 1 + name.length, end.end).trimEnd()
  const closed = body.endsWith('/')
  const p = keptProps(tag, closed ? body.slice(0, -1) : body)
  const props = Object.keys(p).length > 0 ? { p } : {}
  if (tag === 'Meter' || closed) {
    return { part: { el: tag, ...props }, next: end.next }
  }
  const closing = source.indexOf(`</${name}>`, end.next)
  const stop = closing === -1 ? source.length : closing
  const s = parseKpUiTextParts(source.slice(end.next, stop).trim())
  return {
    part: { el: tag, ...props, ...(s.length > 0 ? { s } : {}) },
    next: closing === -1 ? source.length : closing + name.length + 3
  }
}

/** One cell's source as its parts. A cell of plain words stays one string. */
export function parseKpUiRichCell(source: string): KpUiCell {
  const parts: KpUiCellPart[] = []
  let text = ''
  const flush = (): void => {
    parts.push(...parseKpUiTextParts(text))
    text = ''
  }
  for (let at = 0; at < source.length;) {
    const char = source[at] ?? ''
    if (char === '\\') {
      text += source.slice(at, at + 2)
      at += 2
      continue
    }
    const brace = char === '{' ? findKpUiBraceEnd(source, at) : 'literal'
    if (typeof brace === 'number') {
      text += source.slice(at, brace + 1)
      at = brace + 1
      continue
    }
    const element = char === '<' ? readElementAt(source, at) : null
    if (element) {
      flush()
      parts.push(element.part)
      at = element.next
      continue
    }
    text += char
    at += 1
  }
  flush()
  return parts.every((part) => typeof part === 'string') ? parts.join('') : parts
}
