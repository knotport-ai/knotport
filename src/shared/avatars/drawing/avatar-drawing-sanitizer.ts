// A bot's drawn picture arrives as SVG text written by an agent, so it is never trusted: it is parsed
// here and rebuilt from the names and value shapes listed below. Anything not listed is left out, and
// text that isn't a small, whole drawing is refused. No DOM, so the host and every window share it.

export type AvatarDrawingNode = {
  name: string
  attributes: Record<string, string>
  children: AvatarDrawingNode[]
}

export type AvatarDrawing = {
  viewBox: { x: number; y: number; width: number; height: number }
  children: AvatarDrawingNode[]
  /** What was left out, as `<tag>` or `tag@attribute`. */
  dropped: string[]
}

export type AvatarDrawingRefusal =
  | 'too-big'
  | 'doctype'
  | 'not-svg'
  | 'view-box'
  | 'too-complex'
  | 'empty'

export class AvatarDrawingError extends Error {
  constructor(readonly refusal: AvatarDrawingRefusal) {
    super(`avatar_drawing_${refusal}`)
  }
}

export const MAX_AVATAR_DRAWING_LENGTH = 48 * 1024
const MAX_NODES = 600
const MAX_DEPTH = 16
const MAX_PATH_LENGTH = 6000
const MAX_VALUE_LENGTH = 1200
const MAX_VIEW_BOX_SIDE = 4096
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

/** The groups an avatar moves by; a drawing without them still breathes and hops as a whole. */
export const AVATAR_DRAWING_PARTS = ['head', 'back', 'ears', 'eyes', 'hair', 'prop'] as const
export type AvatarDrawingPart = (typeof AVATAR_DRAWING_PARTS)[number]

type Rule = (value: string) => boolean

const matches =
  (pattern: RegExp): Rule =>
  (value) =>
    pattern.test(value)
const oneOf =
  (...words: string[]): Rule =>
  (value) =>
    words.includes(value)

const numbers = matches(/^[-+\d.eE,\s%]+$/)
const color = matches(/^(#[0-9a-f]{3,8}|[a-z]{3,20}|(rgb|hsl)a?\([\d\s.,%/+-]+\))$/i)
const LOCAL_REFERENCE = /^url\(\s*['"]?#([\w-]{1,64})['"]?\s*\)$/
const localReference = matches(LOCAL_REFERENCE)
const paint: Rule = (value) => color(value) || localReference(value)
const name = matches(/^[\w-]{1,64}$/)
const pathData = matches(/^[MmLlHhVvCcSsQqTtAaZz\d\s.,eE+-]+$/)
// One function at a time, so a long value never backtracks.
const TRANSFORM_FUNCTION =
  /^(translate|rotate|scale|skewX|skewY|matrix)\([-+\d.eE,\s]{1,200}\)[\s,]*/
const transform: Rule = (value) => {
  let rest = value
  while (rest) {
    const step = TRANSFORM_FUNCTION.exec(rest)
    if (!step) {
      return false
    }
    rest = rest.slice(step[0].length)
  }
  return value.length > 0
}

const SHAPE: Record<string, Rule> = {
  fill: paint,
  stroke: paint,
  opacity: numbers,
  'fill-opacity': numbers,
  'stroke-opacity': numbers,
  'stroke-width': numbers,
  'stroke-dasharray': numbers,
  'stroke-dashoffset': numbers,
  'stroke-miterlimit': numbers,
  'stroke-linecap': oneOf('butt', 'round', 'square'),
  'stroke-linejoin': oneOf('miter', 'round', 'bevel'),
  'fill-rule': oneOf('nonzero', 'evenodd'),
  'clip-rule': oneOf('nonzero', 'evenodd'),
  'clip-path': localReference,
  transform
}
const UNITS = oneOf('userSpaceOnUse', 'objectBoundingBox')
const GRADIENT: Record<string, Rule> = {
  id: name,
  gradientUnits: UNITS,
  gradientTransform: transform,
  spreadMethod: oneOf('pad', 'reflect', 'repeat')
}

function numeric(...names: string[]): Record<string, Rule> {
  return Object.fromEntries(names.map((attribute) => [attribute, numbers]))
}

const SHAPES: Record<string, Record<string, Rule>> = {
  path: { ...SHAPE, d: pathData },
  circle: { ...SHAPE, ...numeric('cx', 'cy', 'r') },
  ellipse: { ...SHAPE, ...numeric('cx', 'cy', 'rx', 'ry') },
  rect: { ...SHAPE, ...numeric('x', 'y', 'width', 'height', 'rx', 'ry') },
  line: { ...SHAPE, ...numeric('x1', 'y1', 'x2', 'y2') },
  polyline: { ...SHAPE, points: numbers },
  polygon: { ...SHAPE, points: numbers }
}
const ELEMENTS: Record<string, Record<string, Rule>> = {
  ...SHAPES,
  defs: {},
  g: { ...SHAPE, id: name, 'data-anim': oneOf(...AVATAR_DRAWING_PARTS) },
  linearGradient: { ...GRADIENT, ...numeric('x1', 'y1', 'x2', 'y2') },
  radialGradient: { ...GRADIENT, ...numeric('cx', 'cy', 'r', 'fx', 'fy', 'fr') },
  stop: { offset: numbers, 'stop-color': color, 'stop-opacity': numbers },
  clipPath: { id: name, clipPathUnits: UNITS, transform }
}
const ROOT_ATTRIBUTES = new Set(['viewBox', 'width', 'height', 'version', 'preserveAspectRatio'])

type RawNode = { name: string; attributes: Map<string, string>; children: RawNode[] }

const NAME = /[A-Za-z_][\w.:-]*/y
const ATTRIBUTE = /\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y

function parse(text: string): RawNode {
  const fail = (): never => {
    throw new AvatarDrawingError('not-svg')
  }
  const past = (token: string, from: number): number => {
    const end = text.indexOf(token, from)
    return end === -1 ? fail() : end + token.length
  }
  const open: RawNode[] = []
  let root: RawNode | null = null
  let count = 0
  let at = 0
  while (at < text.length) {
    const tag = text.indexOf('<', at)
    if (tag === -1 || open.length === 0) {
      // Words belong inside the drawing, where they are left out; around it they mean it isn't one.
      if (text.slice(at, tag === -1 ? undefined : tag).trim()) {
        fail()
      }
      if (tag === -1) {
        break
      }
    }
    if (text.startsWith('<!--', tag)) {
      at = past('-->', tag + 4)
      continue
    }
    if (text.startsWith('<![CDATA[', tag)) {
      at = open.length > 0 ? past(']]>', tag + 9) : fail()
      continue
    }
    if (text.startsWith('<?xml ', tag) && !root) {
      at = past('?>', tag)
      continue
    }
    const closing = text[tag + 1] === '/'
    NAME.lastIndex = tag + (closing ? 2 : 1)
    const tagName = NAME.exec(text)?.[0] ?? fail()
    at = NAME.lastIndex
    if (closing) {
      const end = /\s*>/y
      end.lastIndex = at
      if (!end.test(text) || open.pop()?.name !== tagName) {
        fail()
      }
      at = end.lastIndex
      continue
    }
    if (root && open.length === 0) {
      fail()
    }
    if (++count > MAX_NODES || open.length >= MAX_DEPTH) {
      throw new AvatarDrawingError('too-complex')
    }
    const node: RawNode = { name: tagName, attributes: new Map(), children: [] }
    for (;;) {
      ATTRIBUTE.lastIndex = at
      const found = ATTRIBUTE.exec(text)
      if (!found) {
        break
      }
      if (node.attributes.has(found[1]!)) {
        fail()
      }
      node.attributes.set(found[1]!, (found[2] ?? found[3] ?? '').trim())
      at = ATTRIBUTE.lastIndex
    }
    const end = /\s*(\/?)>/y
    end.lastIndex = at
    const ending = end.exec(text) ?? fail()
    at = end.lastIndex
    open.at(-1)?.children.push(node)
    root ??= node
    if (!ending[1]) {
      open.push(node)
    }
  }
  return root && open.length === 0 ? root : fail()
}

function readViewBox(value: string | undefined): AvatarDrawing['viewBox'] {
  const [x, y, width, height, ...rest] = (value ?? '').split(/[\s,]+/).map(Number)
  const fits = (side: number | undefined): boolean =>
    side !== undefined && side > 0 && side <= MAX_VIEW_BOX_SIDE
  if (
    rest.length > 0 ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    Math.abs(x!) > MAX_VIEW_BOX_SIDE ||
    Math.abs(y!) > MAX_VIEW_BOX_SIDE ||
    !fits(width) ||
    !fits(height)
  ) {
    throw new AvatarDrawingError('view-box')
  }
  return { x: x!, y: y!, width: width!, height: height! }
}

/** Rebuilds `text` as a drawing made only of allowed shapes; throws `AvatarDrawingError` otherwise. */
export function sanitizeAvatarDrawing(text: string): AvatarDrawing {
  if (text.length > MAX_AVATAR_DRAWING_LENGTH) {
    throw new AvatarDrawingError('too-big')
  }
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)) {
    throw new AvatarDrawingError('doctype')
  }
  const root = parse(text.replace(/^\uFEFF/, ''))
  // An agent may leave the namespace out; the rebuilt drawing always names its own.
  if (root.name !== 'svg' || (root.attributes.get('xmlns') ?? SVG_NAMESPACE) !== SVG_NAMESPACE) {
    throw new AvatarDrawingError('not-svg')
  }
  const viewBox = readViewBox(root.attributes.get('viewBox'))
  const dropped: string[] = []
  for (const attribute of root.attributes.keys()) {
    if (!ROOT_ATTRIBUTES.has(attribute) && !/^xmlns(:|$)/.test(attribute)) {
      dropped.push(`svg@${attribute}`)
    }
  }
  let shapes = 0
  const copy = (source: RawNode): AvatarDrawingNode[] => {
    const rules = Object.hasOwn(ELEMENTS, source.name) ? ELEMENTS[source.name] : undefined
    const namespace = source.attributes.get('xmlns')
    if (!rules || (namespace !== undefined && namespace !== SVG_NAMESPACE)) {
      dropped.push(`<${source.name}>`)
      return []
    }
    const attributes: Record<string, string> = {}
    for (const [attribute, value] of source.attributes) {
      if (attribute === 'xmlns') {
        continue
      }
      const limit = attribute === 'd' ? MAX_PATH_LENGTH : MAX_VALUE_LENGTH
      const rule = Object.hasOwn(rules, attribute) ? rules[attribute] : undefined
      if (!rule || value.length > limit || !rule(value)) {
        dropped.push(`${source.name}@${attribute}`)
        continue
      }
      const reference = LOCAL_REFERENCE.exec(value)
      // The drawing's own names are set apart from the ones its tile adds.
      attributes[attribute] = reference
        ? `url(#d-${reference[1]!.replace(/^d-/, '')})`
        : attribute === 'id'
          ? `d-${value.replace(/^d-/, '')}`
          : value
    }
    if (Object.hasOwn(SHAPES, source.name)) {
      shapes += 1
    }
    return [{ name: source.name, attributes, children: source.children.flatMap(copy) }]
  }
  const children = root.children.flatMap(copy)
  if (shapes === 0) {
    throw new AvatarDrawingError('empty')
  }
  return { viewBox, children, dropped }
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

export function serializeAvatarDrawingNode(node: AvatarDrawingNode): string {
  const attributes = Object.entries(node.attributes)
    .map(([attribute, value]) => ` ${attribute}="${escapeAttribute(value)}"`)
    .join('')
  return node.children.length > 0
    ? `<${node.name}${attributes}>${node.children.map(serializeAvatarDrawingNode).join('')}</${node.name}>`
    : `<${node.name}${attributes}/>`
}

/** The drawing as SVG text again; sanitizing that text gives the same drawing. */
export function serializeAvatarDrawing({ viewBox, children }: AvatarDrawing): string {
  const box = `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`
  return `<svg xmlns="${SVG_NAMESPACE}" viewBox="${box}">${children.map(serializeAvatarDrawingNode).join('')}</svg>`
}

/** An untrusted drawing as the safe text that is stored and shown; null when it is refused. */
export function safeAvatarDrawing(text: string): string | null {
  try {
    return serializeAvatarDrawing(sanitizeAvatarDrawing(text))
  } catch (error) {
    if (error instanceof AvatarDrawingError) {
      return null
    }
    throw error
  }
}

/** The one drawing inside an agent's reply, whatever words or fence came around it. */
export function avatarDrawingInReply(reply: string): string | null {
  const start = reply.indexOf('<svg')
  const end = reply.lastIndexOf('</svg>')
  return start === -1 || end < start ? null : safeAvatarDrawing(reply.slice(start, end + 6))
}
