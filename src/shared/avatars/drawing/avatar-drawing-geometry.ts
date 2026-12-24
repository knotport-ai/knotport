// Where a sanitized drawing's shapes sit, read from their numbers alone: enough to find each eye and
// its middle without laying the drawing out. Curves count by their control points.
import type { AvatarDrawingNode } from './avatar-drawing-sanitizer'

export type Box = { x: number; y: number; width: number; height: number }
type Point = readonly [number, number]
/** SVG's a b c d e f. */
type Matrix = readonly [number, number, number, number, number, number]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

export function numbersIn(value: string | undefined): number[] {
  return (value?.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number)
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5]
  ]
}

function transformMatrix(value: string | undefined): Matrix {
  let matrix = IDENTITY
  for (const [, kind, body] of value?.matchAll(/(\w+)\(([^)]*)\)/g) ?? []) {
    const [a = 0, b, c, d = 0, e = 0, f = 0] = numbersIn(body)
    const radians = (a * Math.PI) / 180
    if (kind === 'translate') {
      matrix = multiply(matrix, [1, 0, 0, 1, a, b ?? 0])
    } else if (kind === 'scale') {
      matrix = multiply(matrix, [a, 0, 0, b ?? a, 0, 0])
    } else if (kind === 'rotate') {
      const [sin, cos] = [Math.sin(radians), Math.cos(radians)]
      const turn: Matrix = [cos, sin, -sin, cos, 0, 0]
      matrix = multiply(
        matrix,
        multiply(multiply([1, 0, 0, 1, b ?? 0, c ?? 0], turn), [1, 0, 0, 1, -(b ?? 0), -(c ?? 0)])
      )
    } else if (kind === 'skewX') {
      matrix = multiply(matrix, [1, 0, Math.tan(radians), 1, 0, 0])
    } else if (kind === 'skewY') {
      matrix = multiply(matrix, [1, Math.tan(radians), 0, 1, 0, 0])
    } else if (kind === 'matrix') {
      matrix = multiply(matrix, [a, b ?? 0, c ?? 0, d, e, f])
    }
  }
  return matrix
}

const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }

function pathPoints(data: string): Point[] {
  const points: Point[] = []
  let [x, y, startX, startY] = [0, 0, 0, 0]
  for (const [, letter, body] of data.matchAll(
    /([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g
  )) {
    const command = letter!.toUpperCase()
    const relative = letter !== command
    if (command === 'Z') {
      ;[x, y] = [startX, startY]
      continue
    }
    const values = numbersIn(body)
    const size = ARGUMENTS[command]!
    for (let at = 0; at + size <= values.length; at += size) {
      const step = values.slice(at, at + size)
      const [baseX, baseY] = relative ? [x, y] : [0, 0]
      if (command === 'H') {
        x = baseX + step[0]!
      } else if (command === 'V') {
        y = baseY + step[0]!
      } else {
        // A curve's radii and flags are not points; its end is.
        const pairs = command === 'A' ? step.slice(5) : step
        for (let pair = 0; pair < pairs.length; pair += 2) {
          points.push([baseX + pairs[pair]!, baseY + pairs[pair + 1]!])
        }
        ;[x, y] = points.at(-1)!
      }
      points.push([x, y])
      if (command === 'M' && at === 0) {
        ;[startX, startY] = [x, y]
      }
    }
  }
  return points
}

function ownPoints(node: AvatarDrawingNode): Point[] {
  const read = (attribute: string): number => numbersIn(node.attributes[attribute])[0] ?? 0
  const corners = (x: number, y: number, width: number, height: number): Point[] => [
    [x, y],
    [x + width, y],
    [x, y + height],
    [x + width, y + height]
  ]
  switch (node.name) {
    case 'rect':
      return corners(read('x'), read('y'), read('width'), read('height'))
    case 'circle':
    case 'ellipse': {
      const rx = read(node.name === 'circle' ? 'r' : 'rx')
      const ry = read(node.name === 'circle' ? 'r' : 'ry')
      return corners(read('cx') - rx, read('cy') - ry, rx * 2, ry * 2)
    }
    case 'line':
      return [
        [read('x1'), read('y1')],
        [read('x2'), read('y2')]
      ]
    case 'polyline':
    case 'polygon': {
      const values = numbersIn(node.attributes.points)
      return values.flatMap((value, at): Point[] =>
        at % 2 === 0 && at + 1 < values.length ? [[value, values[at + 1]!]] : []
      )
    }
    case 'path':
      return pathPoints(node.attributes.d ?? '')
    default:
      return []
  }
}

function drawnPoints(node: AvatarDrawingNode, outer: Matrix): Point[] {
  const matrix = multiply(outer, transformMatrix(node.attributes.transform))
  return [
    ...ownPoints(node).map(([x, y]): Point => [
      matrix[0] * x + matrix[2] * y + matrix[4],
      matrix[1] * x + matrix[3] * y + matrix[5]
    ]),
    ...node.children.flatMap((child) => drawnPoints(child, matrix))
  ]
}

/** The box around `nodes` in the coordinates of the group they sit in; null when they draw nothing. */
export function drawnBox(nodes: readonly AvatarDrawingNode[]): Box | null {
  const points = nodes.flatMap((node) => drawnPoints(node, IDENTITY))
  if (points.length === 0) {
    return null
  }
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}
