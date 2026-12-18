import { taskEdges, type TaskEdge } from './schedule'
import type { NodeData, NodeRelation } from './TaskNode'

type PageEntry = Pick<NodeData, 'item' | 'guard' | 'live'>

/** Curves for one page: prerequisites and conflicts, each with the scan's reason when it gave one. */
export function pageEdges(visible: readonly PageEntry[]): {
  edges: TaskEdge[]
  relationsOf: (key: string) => NodeRelation[]
} {
  const guards = visible.map((row) => row.guard)
  const positions = new Map(guards.map((guard, i) => [guard.key, i]))
  const reasonOf = (owner: number | undefined, key: string, kind: 'after' | 'conflict') =>
    owner === undefined
      ? undefined
      : visible[owner].live?.row.scan?.links?.find((link) => link.key === key && link.kind === kind)
          ?.reason
  const edges = taskEdges(guards).map((edge) => ({
    ...edge,
    reason: edge.conflict ? undefined : reasonOf(positions.get(edge.to), edge.from, 'after')
  }))
  // A prerequisite already orders the pair, so its curve says enough.
  const ordered = new Set(edges.map((edge) => [edge.from, edge.to].sort().join('\n')))
  for (const [index, entry] of visible.entries()) {
    for (const from of entry.live?.row.conflicts ?? []) {
      if (
        (positions.get(from) ?? Infinity) < index &&
        !ordered.has([from, entry.guard.key].sort().join('\n'))
      ) {
        edges.push({
          from,
          to: entry.guard.key,
          conflict: 'workspace',
          reason:
            reasonOf(index, from, 'conflict') ??
            reasonOf(positions.get(from), entry.guard.key, 'conflict')
        })
      }
    }
  }
  const relationsOf = (key: string): NodeRelation[] =>
    edges.flatMap((edge): NodeRelation[] => {
      const peer = edge.from === key ? edge.to : edge.to === key ? edge.from : null
      const item = peer === null ? undefined : visible[positions.get(peer) ?? -1]?.item
      if (!item) {
        return []
      }
      const kind = edge.conflict ? 'conflict' : edge.to === key ? 'after' : 'unblocks'
      return [{ kind, peer: item, reason: edge.reason }]
    })
  return { edges, relationsOf }
}
