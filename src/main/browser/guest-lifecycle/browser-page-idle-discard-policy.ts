import type { BrowserGuestPriorityIndex } from '../../../shared/browser/guest-lifecycle/browser-guest-priority-index'
import type {
  BrowserGuestIdleDiscardToken,
  BrowserGuestVisibilityReport
} from '../../../shared/browser/guest-lifecycle/browser-guest-discard-protection'
import type { BrowserMemorySaverPolicy } from '../../../shared/browser/guest-lifecycle/browser-memory-saver'
import type { SystemMemoryLevel } from '../../memory/system-memory-pressure'
import {
  isUrgentWaitingHiddenEpisode,
  isWaitingHiddenEpisode,
  MAX_REVISITS_BEFORE_IDLE_HOLD,
  nextRevisitDecayAt,
  pruneRevisitTimes,
  type IdleDiscardEpisode,
  type IdleDiscardReason
} from './browser-page-idle-episode'

export type IdleDiscardAdmissionContext = {
  now: number
  policy: BrowserMemorySaverPolicy
  memoryLevel: () => SystemMemoryLevel
  budgetGraceMs: number
  urgentHiddenMs: number
  pressureIdleMs: number
  revisitDecayMs: number
  waitingAndInFlightBudgetCount: number
}

export type IdleDiscardIndexes = {
  deadlines: BrowserGuestPriorityIndex<IdleDiscardEpisode>
  budget: BrowserGuestPriorityIndex<IdleDiscardEpisode>
  revisitDecays: BrowserGuestPriorityIndex<IdleDiscardEpisode>
  urgent: {
    setUrgent: (pageId: string, entry: IdleDiscardEpisode, hiddenAt: number) => void
    deleteUrgent: (pageId: string) => void
    setPressure: (pageId: string, entry: IdleDiscardEpisode, hiddenAt: number) => void
    deletePressure: (pageId: string) => void
    delete: (pageId: string) => void
  }
}

export function unindexIdleDiscardEpisode(indexes: IdleDiscardIndexes, pageId: string): void {
  indexes.deadlines.delete(pageId)
  indexes.budget.delete(pageId)
  indexes.revisitDecays.delete(pageId)
  indexes.urgent.delete(pageId)
}

export function indexIdleDiscardEpisode(
  indexes: IdleDiscardIndexes,
  pageId: string,
  episode: IdleDiscardEpisode,
  revisitDecayMs: number
): void {
  if (isUrgentWaitingHiddenEpisode(episode)) {
    if (episode.urgentRefused) {
      indexes.urgent.deleteUrgent(pageId)
    } else {
      indexes.urgent.setUrgent(pageId, episode, episode.hiddenAt)
    }
  } else {
    indexes.urgent.deleteUrgent(pageId)
  }
  if (isWaitingHiddenEpisode(episode)) {
    indexes.revisitDecays.delete(pageId)
    indexes.deadlines.set(pageId, episode, episode.hiddenAt)
    if (episode.budgetRefused) {
      indexes.budget.delete(pageId)
    } else {
      indexes.budget.set(pageId, episode, episode.hiddenAt)
    }
    if (episode.pressureRefused) {
      indexes.urgent.deletePressure(pageId)
    } else {
      indexes.urgent.setPressure(pageId, episode, episode.hiddenAt)
    }
    return
  }
  indexes.deadlines.delete(pageId)
  indexes.budget.delete(pageId)
  indexes.urgent.deletePressure(pageId)
  const decayAt = isUrgentWaitingHiddenEpisode(episode)
    ? nextRevisitDecayAt(episode, revisitDecayMs)
    : null
  if (decayAt !== null) {
    indexes.revisitDecays.set(pageId, episode, decayAt)
  } else {
    indexes.revisitDecays.delete(pageId)
  }
}

export function computeNextIdleDiscardDelayMs(args: {
  indexes: IdleDiscardIndexes
  policy: BrowserMemorySaverPolicy
  now: () => number
  budgetGraceMs: () => number
  hostComputerUseRemainingMs: () => number
}): number | null {
  const nextIdle = args.indexes.deadlines.peek()
  const nextBudget =
    args.policy.maxHiddenLive > 0 && args.indexes.budget.size > args.policy.maxHiddenLive
      ? args.indexes.budget.peek()
      : undefined
  const nextDecay = args.indexes.revisitDecays.peek()
  if (!nextIdle && !nextBudget && !nextDecay) {
    return null
  }
  let earliest = Number.POSITIVE_INFINITY
  if (nextIdle) {
    earliest = Math.min(earliest, nextIdle.key + args.policy.idleMs)
  }
  if (nextBudget) {
    earliest = Math.min(earliest, nextBudget.key + args.budgetGraceMs())
  }
  if (nextDecay) {
    earliest = Math.min(earliest, nextDecay.key)
  }
  const baseDelay = Math.max(0, earliest - args.now())
  const guardDelay = args.hostComputerUseRemainingMs()
  return guardDelay > 0 ? Math.max(baseDelay, guardDelay) : baseDelay
}

export function isStaleOrDuplicateReport(
  previous: IdleDiscardEpisode | undefined,
  report: BrowserGuestVisibilityReport,
  rendererId: number,
  pinned: boolean
): boolean {
  return Boolean(
    previous &&
    previous.rendererId === rendererId &&
    previous.guestId === report.webContentsId &&
    (report.generation < previous.generation ||
      (previous.generation === report.generation &&
        previous.visible === report.visible &&
        previous.pinned === pinned))
  )
}

export function buildReportedIdleDiscardEpisode(args: {
  previous: IdleDiscardEpisode | undefined
  report: BrowserGuestVisibilityReport
  rendererId: number
  pinned: boolean
  send: IdleDiscardEpisode['send']
  now: () => number
  revisitDecayMs: number
}): IdleDiscardEpisode {
  const { previous, report, rendererId, pinned, send } = args
  const visible = report.visible ?? previous?.visible ?? null
  const sameVisibility = previous?.visible === visible
  const unpinnedWhileHidden = Boolean(previous?.pinned && !pinned && visible === false)
  const revisitTransition = Boolean(previous && previous.visible === false && visible === true)
  const sampleNow =
    revisitTransition || unpinnedWhileHidden || (!sameVisibility && visible === false)
      ? args.now()
      : null
  const revisitTimes =
    revisitTransition && sampleNow !== null
      ? [
          ...pruneRevisitTimes(previous?.revisitTimes ?? [], sampleNow, args.revisitDecayMs),
          sampleNow
        ]
      : (previous?.revisitTimes ?? [])
  const keepHiddenState = sameVisibility && !unpinnedWhileHidden
  return {
    rendererId,
    guestId: report.webContentsId,
    generation: report.generation,
    visible,
    visibilityKnown: report.visible !== null,
    pinned,
    revisitTimes,
    hiddenAt: keepHiddenState ? (previous?.hiddenAt ?? null) : visible === false ? sampleNow : null,
    consumed: keepHiddenState && previous?.consumed === true,
    inFlightReason: null,
    urgentRefused: keepHiddenState && previous?.urgentRefused === true,
    budgetRefused: keepHiddenState && previous?.budgetRefused === true,
    pressureRefused: keepHiddenState && previous?.pressureRefused === true,
    attempt: previous?.attempt ?? 0,
    send
  }
}

/** Checks whether an in-flight discard attempt is still due under current live policy and pressure. */
export function isIdleDiscardEpisodeDue(
  episode: IdleDiscardEpisode,
  hiddenAt: number,
  ctx: IdleDiscardAdmissionContext
): boolean {
  if (episode.revisitTimes.length > MAX_REVISITS_BEFORE_IDLE_HOLD) {
    episode.revisitTimes = pruneRevisitTimes(episode.revisitTimes, ctx.now, ctx.revisitDecayMs)
  }
  const withinRevisitLimit = episode.revisitTimes.length <= MAX_REVISITS_BEFORE_IDLE_HOLD
  const reason = episode.inFlightReason
  if (withinRevisitLimit && ctx.now >= hiddenAt + ctx.policy.idleMs) {
    return true
  }
  if (reason === 'urgent') {
    return ctx.now >= hiddenAt + ctx.urgentHiddenMs && ctx.memoryLevel() === 'critical'
  }
  if (!withinRevisitLimit) {
    return false
  }
  if (reason === 'pressure') {
    const thresholdMs = Math.min(ctx.policy.idleMs, ctx.pressureIdleMs)
    if (!Number.isFinite(thresholdMs) || ctx.now < hiddenAt + thresholdMs) {
      return false
    }
    const level = ctx.memoryLevel()
    return level === 'moderate' || level === 'critical'
  }
  if (reason === 'budget') {
    return (
      ctx.policy.maxHiddenLive > 0 &&
      ctx.now >= hiddenAt + ctx.budgetGraceMs &&
      ctx.waitingAndInFlightBudgetCount > ctx.policy.maxHiddenLive
    )
  }
  return false
}

export function pruneExpiredRevisitEpisodes(
  indexes: IdleDiscardIndexes,
  now: number,
  revisitDecayMs: number
): void {
  while (true) {
    const next = indexes.revisitDecays.peek()
    if (!next || next.key > now) {
      break
    }
    indexes.revisitDecays.pop()
    next.entry.revisitTimes = pruneRevisitTimes(next.entry.revisitTimes, now, revisitDecayMs)
    indexIdleDiscardEpisode(indexes, next.pageId, next.entry, revisitDecayMs)
  }
}

export function pickNextDueIdleOrBudgetCandidate(
  indexes: IdleDiscardIndexes,
  policy: BrowserMemorySaverPolicy,
  now: number,
  budgetGraceMs: number
): { pageId: string; episode: IdleDiscardEpisode; reason: 'idle' | 'budget' } | null {
  const nextIdle = indexes.deadlines.peek()
  if (nextIdle && nextIdle.key + policy.idleMs <= now) {
    return { pageId: nextIdle.pageId, episode: nextIdle.entry, reason: 'idle' }
  }
  const nextBudget =
    policy.maxHiddenLive > 0 && indexes.budget.size > policy.maxHiddenLive
      ? indexes.budget.peek()
      : undefined
  if (nextBudget && nextBudget.key + budgetGraceMs <= now) {
    return { pageId: nextBudget.pageId, episode: nextBudget.entry, reason: 'budget' }
  }
  return null
}

export function applyIdleDiscardRefusal(
  indexes: IdleDiscardIndexes,
  pageId: string,
  episode: IdleDiscardEpisode,
  revisitDecayMs: number
): void {
  const reason: IdleDiscardReason | null = episode.inFlightReason
  episode.inFlightReason = null
  if (reason !== 'urgent' && reason !== 'budget' && reason !== 'pressure') {
    return
  }
  episode.consumed = false
  if (reason === 'urgent') {
    episode.urgentRefused = true
  } else if (reason === 'budget') {
    episode.budgetRefused = true
  } else {
    episode.pressureRefused = true
  }
  indexIdleDiscardEpisode(indexes, pageId, episode, revisitDecayMs)
}

export type PendingIdleDiscard = { episode: IdleDiscardEpisode | undefined; retired: boolean }

export function countInFlightBudgetDiscards(pending: Map<number, PendingIdleDiscard>): number {
  let count = 0
  for (const entry of pending.values()) {
    if (!entry.retired && entry.episode?.inFlightReason === 'budget') {
      count += 1
    }
  }
  return count
}

export function matchPendingIdleDiscard(
  pages: Map<string, IdleDiscardEpisode>,
  pending: Map<number, PendingIdleDiscard>,
  pageId: string,
  guestId: number,
  token: BrowserGuestIdleDiscardToken
): IdleDiscardEpisode | undefined {
  const episode = pages.get(pageId)
  const request = pending.get(guestId)
  return episode &&
    episode.guestId === guestId &&
    episode.rendererId === token.rendererId &&
    episode.generation === token.generation &&
    episode.attempt === token.attempt &&
    request?.episode === episode &&
    !request.retired
    ? episode
    : undefined
}
