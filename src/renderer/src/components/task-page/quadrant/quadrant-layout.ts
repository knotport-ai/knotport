import type { TaskEdge } from './schedule'

/** Group related tasks onto one page. Pages fill in order of each group's newest task. */
export function packPages<T>(
  rows: readonly T[],
  size: number,
  keyOf: (row: T) => string,
  relatedOf: (row: T) => readonly string[]
): T[][] {
  const index = new Map(rows.map((row, i) => [keyOf(row), i]))
  const parent = rows.map((_, i) => i)
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (const [i, row] of rows.entries()) {
    for (const key of relatedOf(row)) {
      const j = index.get(key)
      if (j === undefined) {
        continue
      }
      const a = find(i)
      const b = find(j)
      // The earliest member roots its group, so groups keep the rows' order.
      parent[Math.max(a, b)] = Math.min(a, b)
    }
  }
  const groups = new Map<number, number[]>()
  for (const i of rows.keys()) {
    const root = find(i)
    const members = groups.get(root)
    if (members) {
      members.push(i)
    } else {
      groups.set(root, [i])
    }
  }
  const pages: number[][] = []
  for (const members of [...groups.entries()].sort(([a], [b]) => a - b).map(([, m]) => m)) {
    for (let start = 0; start < members.length; start += size) {
      const chunk = members.slice(start, start + size)
      const page = pages.find((entry) => entry.length + chunk.length <= size)
      if (page) {
        page.push(...chunk)
      } else {
        pages.push(chunk)
      }
    }
  }
  return pages.map((page) => page.toSorted((a, b) => a - b).map((i) => rows[i]))
}

export type NodeBox = {
  key: string
  /** Center in plane pixels. */
  x: number
  y: number
  width: number
  height: number
  /** A node being dragged stays under the pointer. */
  fixed?: boolean
}

type Region = { left: number; right: number; top: number; bottom: number }

/** The node's own quadrant, so a nudge never moves it across an axis. */
function regionOf(node: NodeBox, width: number, height: number, margin: number): Region {
  const gap = 6
  const halfW = node.width / 2
  const halfH = node.height / 2
  const east = node.x >= width / 2
  const north = node.y <= height / 2
  return {
    left: east ? width / 2 + gap + halfW : -margin + halfW,
    right: east ? width + margin - halfW : width / 2 - gap - halfW,
    top: north ? -16 + halfH : height / 2 + gap + halfH,
    bottom: north ? height / 2 - gap - halfH : height + 16 - halfH
  }
}

function clamp(value: number, low: number, high: number) {
  return low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value))
}

/** Push overlapping nodes apart inside their quadrants. Deterministic for a given input. */
export function relaxNodes(
  nodes: readonly NodeBox[],
  width: number,
  height: number,
  margin = 88
): Map<string, { x: number; y: number }> {
  const gap = 6
  const boxes = nodes.map((node) => ({ ...node, region: regionOf(node, width, height, margin) }))
  for (const box of boxes) {
    if (!box.fixed) {
      box.x = clamp(box.x, box.region.left, box.region.right)
      box.y = clamp(box.y, box.region.top, box.region.bottom)
    }
  }
  for (let pass = 0; pass < 80; pass++) {
    let moved = false
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const overlapX = (a.width + b.width) / 2 + gap - Math.abs(dx)
        const overlapY = (a.height + b.height) / 2 + gap - Math.abs(dy)
        if (overlapX <= 0 || overlapY <= 0 || (a.fixed && b.fixed)) {
          continue
        }
        moved = true
        // Prefer the vertical nudge: it keeps each task's place on the time axis.
        const vertical = overlapY <= overlapX * 1.6
        const amount = vertical ? overlapY : overlapX
        const delta = vertical ? dy : dx
        const sign = delta > 0 || (delta === 0 && j > i) ? 1 : -1
        const shareA = a.fixed ? 0 : b.fixed ? 1 : 0.5
        const shareB = 1 - shareA
        if (vertical) {
          a.y -= sign * amount * shareA
          b.y += sign * amount * shareB
        } else {
          a.x -= sign * amount * shareA
          b.x += sign * amount * shareB
        }
        for (const box of [a, b]) {
          if (!box.fixed) {
            box.x = clamp(box.x, box.region.left, box.region.right)
            box.y = clamp(box.y, box.region.top, box.region.bottom)
          }
        }
      }
    }
    if (!moved) {
      break
    }
  }
  return new Map(boxes.map((box) => [box.key, { x: box.x, y: box.y }]))
}

type Point = { x: number; y: number }

/** A smooth curve leaving and entering the facing sides of two node boxes, and its midpoint. */
export function edgeCurve(from: NodeBox, to: NodeBox, arrowGap = 0) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const clearX = Math.abs(dx) - (from.width + to.width) / 2
  const clearY = Math.abs(dy) - (from.height + to.height) / 2
  const horizontal = clearX > 12 || (clearX > clearY && clearX > -from.width / 2)
  const sx = Math.sign(dx) || 1
  const sy = Math.sign(dy) || 1
  const start: Point = horizontal
    ? { x: from.x + (sx * from.width) / 2, y: from.y }
    : { x: from.x, y: from.y + (sy * from.height) / 2 }
  const end: Point = horizontal
    ? { x: to.x - sx * (to.width / 2 + arrowGap), y: to.y }
    : { x: to.x, y: to.y - sy * (to.height / 2 + arrowGap) }
  const reach = horizontal
    ? Math.max(24, Math.abs(end.x - start.x) * 0.5)
    : Math.max(18, Math.abs(end.y - start.y) * 0.5)
  const c1: Point = horizontal
    ? { x: start.x + sx * reach, y: start.y }
    : { x: start.x, y: start.y + sy * reach }
  const c2: Point = horizontal
    ? { x: end.x - sx * reach, y: end.y }
    : { x: end.x, y: end.y - sy * reach }
  const round = (value: number) => Math.round(value * 10) / 10
  return {
    d: `M${round(start.x)} ${round(start.y)} C${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(end.x)} ${round(end.y)}`,
    mid: {
      x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8,
      y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8
    }
  }
}

/** The prerequisites and dependents a task chains through, and the tasks it conflicts with. */
export function relatedChain(key: string, edges: readonly TaskEdge[]): Set<string> {
  const chain = new Set([key])
  for (const direction of ['up', 'down'] as const) {
    const pending = [key]
    while (pending.length) {
      const current = pending.pop()!
      for (const edge of edges) {
        if (edge.conflict) {
          continue
        }
        const next =
          direction === 'up' ? edge.to === current && edge.from : edge.from === current && edge.to
        if (next && !chain.has(next)) {
          chain.add(next)
          pending.push(next)
        }
      }
    }
  }
  for (const edge of edges) {
    if (edge.conflict && (edge.from === key || edge.to === key)) {
      chain.add(edge.from === key ? edge.to : edge.from)
    }
  }
  return chain
}
