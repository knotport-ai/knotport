// A sanitized drawing set in Knotport's own tile and moved by Knotport's own keyframes. The tile and its
// crop never move; the character moves inside it, and whatever shows the picture rounds its corners. The result is a self-contained SVG image, so nothing in
// it can run or load, and it plays wherever a picture is shown.
import { drawnBox, numbersIn, type Box } from './avatar-drawing-geometry'
import {
  AVATAR_MOTION,
  type AvatarDrawingState,
  type AvatarMotionPart
} from './avatar-drawing-motion'
import {
  AVATAR_DRAWING_PARTS,
  sanitizeAvatarDrawing,
  serializeAvatarDrawingNode,
  type AvatarDrawing,
  type AvatarDrawingNode
} from './avatar-drawing-sanitizer'

export const AVATAR_TILE_COLOR = '#1A1A1D'
/** The style's tile is 120 units wide; its joints below are in those units. */
const STYLE_SIDE = 120
const JOINTS: Record<Exclude<AvatarMotionPart, 'eye' | 'gaze'>, readonly [number, number]> = {
  all: [20, 120],
  head: [38, 118],
  back: [60, 20],
  ears: [60, 60],
  hair: [60, 14],
  prop: [60, 62]
}

const round = (value: number): string => String(Math.round(value * 100) / 100)

function group(part: AvatarMotionPart, origin: readonly [number, number], inside: string): string {
  return `<g class="k-${part}" style="transform-origin:${round(origin[0])}px ${round(origin[1])}px">${inside}</g>`
}

function middle(box: Box): readonly [number, number] {
  return [box.x + box.width / 2, box.y + box.height / 2]
}

/** The first solid colour in the eye, which the happy curve is drawn in. */
function firstFill(nodes: readonly AvatarDrawingNode[], inherited: string): string {
  for (const node of nodes) {
    const own = node.attributes.fill ?? inherited
    if (node.name === 'g') {
      const inner = firstFill(node.children, own)
      if (inner) {
        return inner
      }
    } else if (own && own !== 'none') {
      return own
    }
  }
  return ''
}

/** Each eye closes on its own middle: the eye shapes are told apart as a left and a right one. */
function eyes(shapes: readonly AvatarDrawingNode[], happy: boolean, inherited: string): string {
  const only = shapes.length === 1 ? shapes[0] : undefined
  if (only?.name === 'g') {
    const fill = only.attributes.fill ?? inherited
    return serializeAvatarDrawingNode({ ...only, children: [] }).replace(
      /\/>$/,
      `>${eyes(only.children, happy, fill)}</g>`
    )
  }
  const whole = drawnBox(shapes)
  if (!whole) {
    return ''
  }
  const flat = shapes.flatMap((node) =>
    node.name === 'g' && Object.keys(node.attributes).length === 0 ? node.children : [node]
  )
  const centre = middle(whole)[0]
  const sides: [AvatarDrawingNode[], AvatarDrawingNode[]] = [[], []]
  for (const shape of flat) {
    const box = drawnBox([shape])
    if (box) {
      sides[middle(box)[0] < centre ? 0 : 1].push(shape)
    }
  }
  return sides
    .map((side) => {
      const box = drawnBox(side)
      if (!box) {
        return ''
      }
      const [x, y] = middle(box)
      const reach = box.height * 0.27
      const drawn = happy
        ? `<path d="M${round(x - reach)} ${round(y + reach * 0.55)}Q${round(x)} ${round(y - reach * 1.25)} ${round(x + reach)} ${round(y + reach * 0.55)}" fill="none" stroke="${firstFill(side, inherited) || '#333'}" stroke-width="${round(box.height * 0.19)}" stroke-linecap="round"/>`
        : side.map(serializeAvatarDrawingNode).join('')
      return group('eye', [x, y], drawn)
    })
    .join('')
}

function isTile(node: AvatarDrawingNode, { viewBox }: AvatarDrawing): boolean {
  const read = (attribute: string): number => numbersIn(node.attributes[attribute])[0] ?? 0
  return (
    node.name === 'rect' &&
    node.attributes.transform === undefined &&
    read('x') <= viewBox.x &&
    read('y') <= viewBox.y &&
    (node.attributes.width === '100%' || read('width') >= viewBox.width) &&
    (node.attributes.height === '100%' || read('height') >= viewBox.height)
  )
}

function keyframes(state: AvatarDrawingState, at: number | undefined, unit: number): string {
  // A drawing on another canvas moves as far, for its size, as one on the style's own.
  const scaled = (frames: string): string =>
    unit === 1
      ? frames
      : frames.replace(/([-\d.]+)px/g, (_, length: string) => `${round(Number(length) * unit)}px`)
  return Object.entries(AVATAR_MOTION[state])
    .map(([part, { frames, seconds, delay = 0, easing = 'ease-in-out' }]) => {
      const start = at === undefined ? delay : delay - at
      const paused = at === undefined ? '' : ' paused'
      return `@keyframes m-${part}{${scaled(frames)}}.k-${part}{animation:m-${part} ${seconds}s ${easing} ${round(start)}s infinite${paused}}`
    })
    .join('')
}

/** The drawing as an animated tile in `state`, held at `at` seconds into its loop when given. */
export function animatedAvatarSvg(
  drawing: AvatarDrawing,
  state: AvatarDrawingState,
  at?: number
): string {
  const { viewBox: box } = drawing
  const unit = box.width / STYLE_SIDE
  const joint = (part: keyof typeof JOINTS): readonly [number, number] => [
    box.x + JOINTS[part][0] * unit,
    box.y + JOINTS[part][1] * unit
  ]
  const draw = (node: AvatarDrawingNode): string => {
    const part = AVATAR_DRAWING_PARTS.find((known) => known === node.attributes['data-anim'])
    if (part === 'eyes') {
      const shapes = eyes([node], state === 'happy', node.attributes.fill ?? '')
      return shapes ? group('gaze', [box.x, box.y], shapes) : ''
    }
    const inside =
      node.children.length > 0
        ? serializeAvatarDrawingNode({ ...node, children: [] }).replace(
            /\/>$/,
            `>${node.children.map(draw).join('')}</${node.name}>`
          )
        : serializeAvatarDrawingNode(node)
    return part ? group(part, joint(part), inside) : inside
  }
  const body = drawing.children.filter((node) => !isTile(node, drawing)).map(draw)
  const tile = `x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}"`
  const reduced =
    at === undefined ? '@media (prefers-reduced-motion:reduce){*{animation:none!important}}' : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.width} ${box.height}"><style>[class^=k-]{transform-box:view-box}${keyframes(state, at, unit)}${reduced}</style><rect ${tile} fill="${AVATAR_TILE_COLOR}"/>${group('all', joint('all'), body.join(''))}</svg>`
}

export function animatedAvatarSrc(
  drawing: AvatarDrawing,
  state: AvatarDrawingState,
  at?: number
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(animatedAvatarSvg(drawing, state, at))}`
}

/** Reads a stored drawing for showing; null when it isn't one, so the still picture shows instead. */
export function readAvatarDrawing(svg: string | null | undefined): AvatarDrawing | null {
  if (!svg) {
    return null
  }
  try {
    return sanitizeAvatarDrawing(svg)
  } catch {
    return null
  }
}
