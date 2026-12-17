import type { TaskBoardCard } from '../board/use-task-board-columns'
import { schedule, type Quadrant, type TaskGuard } from './schedule'

// Only the scheduling layer is simulated. Provider identities, references and details stay intact.
const positions = {
  1: [
    [0.84, 0.84],
    [0.66, 0.63],
    [0.6, 0.96]
  ],
  2: [
    [0.16, 0.77],
    [0.36, 0.61],
    [0.37, 0.94]
  ],
  3: [
    [0.86, 0.33],
    [0.65, 0.12],
    [0.62, 0.42]
  ],
  4: [
    [0.29, 0.15],
    [0.1, 0.34],
    [0.04, 0.04]
  ]
} as const
const order: Quadrant[] = [1, 2, 3, 4, 2, 1, 3, 4, 1, 2, 3, 4]
export const PAGE_SIZE = order.length
const tiers = ['L3', 'L2', 'L1', 'L1', 'L2', 'L2'] as const

function project({ item: { source } }: TaskBoardCard): string {
  if (source.provider === 'knotport') {
    return source.kind === 'item' ? source.bot.id : source.worker.paneKey
  }
  if (source.provider === 'linear') {
    return source.item.workspaceId ?? 'linear'
  }
  return [source.provider, source.item.repoHostId, source.item.repoId].join('/')
}

export function previewSchedule(cards: TaskBoardCard[], now: number): TaskGuard[] {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0 }
  const lastByProject = new Map<string, { key: string; count: number }>()
  return cards.map((card, index) => {
    const preferred = card.column === 'needs-you' ? 2 : card.agent === 'working' ? 1 : order[index]
    const quadrant = counts[preferred] < 3 ? preferred : order.find((q) => counts[q] < 3)!
    const [x, y] = positions[quadrant][counts[quadrant]++]
    const scope = project(card)
    const previous = lastByProject.get(scope)
    const writer = previous?.count ?? 0
    lastByProject.set(scope, { key: card.item.key, count: writer + 1 })
    // Simulate a shared writer on each project's first and second work items.
    const tier = tiers[index % tiers.length]
    return {
      key: card.item.key,
      provider: card.item.provider,
      tier,
      after: previous && writer !== 1 ? [previous.key] : [],
      writes: [scope + (writer < 2 ? '/src/session.ts' : `/src/module-${writer}.ts`)],
      runMinutes: { L1: 4, L2: 8, L3: 13 }[tier],
      ...schedule({ x, y }, now)
    }
  })
}
