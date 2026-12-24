import type { KpUiElementNode } from '../document/kp-ui-document'
import type { KpUiPaint } from '../document/kp-ui-drawing-catalog'
import { readKpUiProp } from '../document/kp-ui-props'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { readId, readList, readPaint, readRecords, readWords } from './kp-ui-record-reading'

export type KpUiFlowNode = {
  readonly id: string
  readonly lane: string | null
  readonly title: string
  readonly sub: string | null
  readonly icon: string | null
  readonly tone: KpUiPaint | null
}
export type KpUiFlowEdge = {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly label: string | null
  readonly active: boolean
}
export type KpUiFlowData = {
  readonly lanes: readonly { readonly id: string; readonly label: string }[]
  readonly nodes: readonly KpUiFlowNode[]
  readonly edges: readonly KpUiFlowEdge[]
}

const MAX_NODES = 40

/** An active entry names an edge, as its id, `from-to` or `from>to`. */
function isActive(active: ReadonlySet<string>, id: string, from: string, to: string): boolean {
  return [id, `${from}-${to}`, `${from}>${to}`, `${from}->${to}`].some((name) => active.has(name))
}

export function readKpUiFlow(node: KpUiElementNode, scope: KpUiScope): KpUiFlowData {
  const active = new Set(readList(readKpUiProp(node, 'active', scope)).map(String))
  const lanes = readRecords(readKpUiProp(node, 'lanes', scope))
    .slice(0, 6)
    .map((lane, index) => ({
      id: readId(lane, index),
      label: readWords(lane, 'label', 'title', 'name') ?? readId(lane, index)
    }))
  const nodes = readRecords(readKpUiProp(node, 'nodes', scope))
    .slice(0, MAX_NODES)
    .map((entry, index): KpUiFlowNode => {
      const id = readId(entry, index)
      return {
        id,
        lane: readWords(entry, 'lane'),
        title: readWords(entry, 'title', 'label', 'name') ?? id,
        sub: readWords(entry, 'sub', 'hint', 'text'),
        icon: readWords(entry, 'icon'),
        tone: readPaint(entry.tone)
      }
    })
  const known = new Set(nodes.map(({ id }) => id))
  const edges = readRecords(readKpUiProp(node, 'edges', scope)).flatMap((edge): KpUiFlowEdge[] => {
    const from = readWords(edge, 'from') ?? ''
    const to = readWords(edge, 'to') ?? ''
    const id = readWords(edge, 'id') ?? `${from}-${to}`
    return known.has(from) && known.has(to) && from !== to
      ? [
          {
            id,
            from,
            to,
            label: readWords(edge, 'label'),
            active: edge.active === true || isActive(active, id, from, to)
          }
        ]
      : []
  })
  return { lanes, nodes, edges }
}

export type KpUiBox = {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
export type KpUiFlowLayout = {
  readonly width: number
  readonly height: number
  readonly lanes: readonly (KpUiBox & { readonly id: string; readonly label: string })[]
  readonly boxes: ReadonlyMap<string, KpUiBox>
}

const WIDTH = 688
const NODE_HEIGHT = 56
const ROW_GAP = 28

/** How many steps lead to each node. Edges that close a circle are left out of the count. */
function stepsTo({ nodes, edges }: KpUiFlowData): ReadonlyMap<string, number> {
  const steps = new Map(nodes.map(({ id }) => [id, 0]))
  const order = new Map(nodes.map(({ id }, index) => [id, index]))
  const forward = edges.filter((edge) => (order.get(edge.from) ?? 0) < (order.get(edge.to) ?? 0))
  for (let round = 0; round < nodes.length; round++) {
    for (const { from, to } of forward) {
      steps.set(to, Math.max(steps.get(to) ?? 0, (steps.get(from) ?? 0) + 1))
    }
  }
  return steps
}

/** Nodes in columns: the lanes they name, or else one column for each step along the edges. */
function columnsOf(data: KpUiFlowData): { label: string | null; ids: string[] }[] {
  const { lanes, nodes } = data
  if (lanes.length > 0) {
    return lanes.map((lane, index) => ({
      label: lane.label,
      ids: nodes
        .filter(
          (node) =>
            node.lane === lane.id ||
            node.lane === lane.label ||
            // A node of no known lane still has to stand somewhere.
            (index === 0 && !lanes.some(({ id, label }) => id === node.lane || label === node.lane))
        )
        .map(({ id }) => id)
    }))
  }
  const steps = stepsTo(data)
  const count = Math.max(0, ...steps.values()) + 1
  return Array.from({ length: count }, (_, step) => ({
    label: null,
    ids: nodes.filter(({ id }) => steps.get(id) === step).map(({ id }) => id)
  })).filter(({ ids }) => ids.length > 0)
}

/** Steps under each other, for a chain too long to stand side by side. */
function layOutRows(rows: readonly { ids: string[] }[]): KpUiFlowLayout {
  const boxes = new Map<string, KpUiBox>()
  rows.forEach(({ ids }, row) => {
    const w = Math.min(300, (WIDTH - 24 * (ids.length - 1)) / ids.length)
    const left = (WIDTH - w * ids.length - 24 * (ids.length - 1)) / 2
    ids.forEach((id, index) => {
      boxes.set(id, {
        x: left + index * (w + 24),
        y: row * (NODE_HEIGHT + ROW_GAP),
        w,
        h: NODE_HEIGHT
      })
    })
  })
  const height = rows.length * (NODE_HEIGHT + ROW_GAP) - ROW_GAP
  return { width: WIDTH, height: Math.max(NODE_HEIGHT, height), lanes: [], boxes }
}

export function layOutKpUiFlow(data: KpUiFlowData): KpUiFlowLayout {
  const columns = columnsOf(data)
  const titled = data.lanes.length > 0
  if (!titled && columns.length > 4) {
    return layOutRows(columns)
  }
  const count = Math.max(1, columns.length)
  const gap = count <= 2 ? 140 : count === 3 ? 72 : count === 4 ? 44 : 26
  const w = Math.min(300, (WIDTH - gap * (count - 1)) / count)
  const left = (WIDTH - w * count - gap * (count - 1)) / 2
  const [top, side, bottom] = titled ? [42, 12, 14] : [0, 0, 0]
  const most = Math.max(1, ...columns.map(({ ids }) => ids.length))
  const inner = most * NODE_HEIGHT + (most - 1) * ROW_GAP
  const boxes = new Map<string, KpUiBox>()
  columns.forEach(({ ids }, column) => {
    const used = ids.length * NODE_HEIGHT + (ids.length - 1) * ROW_GAP
    ids.forEach((id, row) => {
      boxes.set(id, {
        x: left + column * (w + gap) + side,
        y: top + (inner - used) / 2 + row * (NODE_HEIGHT + ROW_GAP),
        w: w - side * 2,
        h: NODE_HEIGHT
      })
    })
  })
  const height = top + inner + bottom
  return {
    width: WIDTH,
    height,
    boxes,
    lanes: titled
      ? data.lanes.map((lane, column) => ({
          ...lane,
          x: left + column * (w + gap),
          y: 0,
          w,
          h: height
        }))
      : []
  }
}

const HEAD = 7

/** The line of an edge, and where a label on it stands. */
export function kpUiFlowPath(
  from: KpUiBox,
  to: KpUiBox,
  /** Moves a pair of opposite edges apart. */
  shift: number
): { d: string; x: number; y: number } {
  const middle = (box: KpUiBox) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
  const a = middle(from)
  const b = middle(to)
  const overlap = Math.min(from.x + from.w, to.x + to.w) - Math.max(from.x, to.x)
  if (overlap > 20) {
    const down = b.y > a.y
    const start = down ? from.y + from.h : from.y
    const end = down ? to.y - HEAD : to.y + to.h + HEAD
    if (Math.abs(end - start) > ROW_GAP * 2 && Math.abs(a.x - b.x) < 1) {
      // Past the nodes in between, along the side of the column.
      const edge = from.x + from.w
      // The curve reaches three quarters of the way there, which keeps it inside its lane.
      const out = edge + 14
      const line = `M${edge} ${a.y + shift}C${out} ${a.y + shift} ${out} ${b.y + shift} ${edge + HEAD} ${b.y + shift}`
      return { d: line, x: out, y: (a.y + b.y) / 2 }
    }
    const x1 = a.x + shift
    const x2 = b.x + shift
    const half = (start + end) / 2
    return {
      d: `M${x1} ${start}C${x1} ${half} ${x2} ${half} ${x2} ${end}`,
      x: (x1 + x2) / 2,
      y: half
    }
  }
  const right = b.x > a.x
  const x1 = right ? from.x + from.w : from.x
  const x2 = right ? to.x - HEAD : to.x + to.w + HEAD
  const half = (x1 + x2) / 2
  const y1 = a.y + shift
  const y2 = b.y + shift
  return { d: `M${x1} ${y1}C${half} ${y1} ${half} ${y2} ${x2} ${y2}`, x: half, y: (y1 + y2) / 2 }
}
