// Knotport's own long work on the Tasks board: bot items and standalone orchestration workers, mapped onto
// the same five columns as provider tasks, and folded together with the PRs and workers they already show.
import type { BotItem } from '../bots/bot-items'
import { TASK_BOARD_DONE_WINDOW_MS, type TaskBoardColumnId } from './task-board-status'

function withinDoneWindow(at: number | null, now: number): boolean {
  return at !== null && Number.isFinite(at) && now - at <= TASK_BOARD_DONE_WINDOW_MS
}

/**
 * A bot item's column: planned → Todo, working → In progress, needs you → Needs you, waiting → In review
 * while it waits on an open PR and In progress otherwise, done and canceled → Done for 7 days after they
 * closed (the last update when an older host sends no close time).
 */
export function deriveKnotportItemColumn(
  item: Pick<BotItem, 'status' | 'closedAt' | 'updatedAt'> & { waitsOnPr: boolean },
  now: number
): TaskBoardColumnId | null {
  switch (item.status) {
    case 'planned':
      return 'todo'
    case 'working':
      return 'in-progress'
    case 'needs_you':
      return 'needs-you'
    case 'waiting':
      return item.waitsOnPr ? 'in-review' : 'in-progress'
    case 'done':
    case 'canceled':
      return withinDoneWindow(item.closedAt ?? item.updatedAt, now) ? 'done' : null
  }
}

export type KnotportWorkerDispatchStatus =
  | 'pending'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'circuit_broken'

/**
 * A standalone worker's column: pending → Todo; running → In progress, or Needs you while its agent waits
 * for input or approval; completed, failed or stopped by the breaker → Done for 7 days after its last update.
 */
export function deriveKnotportWorkerColumn(
  worker: {
    dispatchStatus: KnotportWorkerDispatchStatus | null
    agentState: string | null
    updatedAt: number
  },
  now: number
): TaskBoardColumnId | null {
  switch (worker.dispatchStatus) {
    case 'pending':
      return 'todo'
    case 'completed':
    case 'failed':
    case 'circuit_broken':
      return withinDoneWindow(worker.updatedAt, now) ? 'done' : null
    case null:
    case 'dispatched':
      return worker.agentState === 'waiting' || worker.agentState === 'blocked'
        ? 'needs-you'
        : 'in-progress'
  }
}

const OPEN_PR_STATES = new Set(['open', 'draft'])

/** The PRs an item links, directly or through a worker's branch, as `owner/repo#n`, lowercased. */
export function botItemPrRefs(
  item: Pick<BotItem, 'links'>
): { ref: string; state: 'open' | 'draft' | 'merged' | 'closed' | null }[] {
  const refs = new Map<string, 'open' | 'draft' | 'merged' | 'closed' | null>()
  for (const link of item.links) {
    if (link.kind === 'pr') {
      const state = link.pr?.shown ? link.pr.state : null
      refs.set(link.ref.toLowerCase(), state)
    } else if (link.kind === 'dispatch' && link.pr?.shown) {
      refs.set(link.pr.ref.toLowerCase(), link.pr.state)
    }
  }
  return [...refs].map(([ref, state]) => ({ ref, state }))
}

/** Waiting on a PR: a waiting item with a linked PR that is still open or a draft. */
export function botItemWaitsOnPr(item: Pick<BotItem, 'status' | 'links'>): boolean {
  return (
    item.status === 'waiting' &&
    botItemPrRefs(item).some(({ state }) => state !== null && OPEN_PR_STATES.has(state))
  )
}

/** The Dispatches an item links: each step of a follow-up chain and its newest. */
export function botItemDispatchIds(item: Pick<BotItem, 'links'>): string[] {
  const ids = new Set<string>()
  for (const link of item.links) {
    if (link.kind === 'dispatch') {
      ids.add(link.ref)
      if (link.latest) {
        ids.add(link.latest)
      }
    }
  }
  return [...ids]
}

export type TaskBoardDedupeRow = {
  key: string
  /** A provider PR's `owner/repo#n`, lowercased. */
  prRef?: string | null
  /** A standalone worker's Dispatch. */
  dispatchId?: string | null
  /** A bot item's linked PRs (lowercased) and Dispatches. */
  linkedPrRefs?: readonly string[]
  linkedDispatchIds?: readonly string[]
}

/**
 * One card per piece of work: a provider PR that a bot item links, and a worker that a bot item already
 * shows, fold into that item's card. Returns each folded row's key mapped to the item's key; the first item
 * to claim a PR or Dispatch keeps it.
 */
export function taskBoardFoldedRows(rows: readonly TaskBoardDedupeRow[]): Map<string, string> {
  const prOwner = new Map<string, string>()
  const dispatchOwner = new Map<string, string>()
  for (const row of rows) {
    for (const ref of row.linkedPrRefs ?? []) {
      if (!prOwner.has(ref)) {
        prOwner.set(ref, row.key)
      }
    }
    for (const id of row.linkedDispatchIds ?? []) {
      if (!dispatchOwner.has(id)) {
        dispatchOwner.set(id, row.key)
      }
    }
  }
  const folded = new Map<string, string>()
  for (const row of rows) {
    const owner =
      (row.prRef ? prOwner.get(row.prRef) : undefined) ??
      (row.dispatchId ? dispatchOwner.get(row.dispatchId) : undefined)
    if (owner && owner !== row.key) {
      folded.set(row.key, owner)
    }
  }
  return folded
}
