// Shared smooth collapse-out container for active Bot Working placeholders across 1:1 DM,
// Unified Group, and Private Mode. Preserves Item 55 single-Bot zero-gap atomic swap while
// smoothly collapsing completed runs when multiple Bots run concurrently or finish out of order.
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { useOpenBotRunTraces } from '../bots/shared-bot-session-inspector'

export const WORKING_RUN_EXIT_DURATION_MS = 220

export type WorkingRunListItemLike = {
  runId: string
  botId: string
  state: 'queued' | 'claimed' | 'working' | 'offline'
}

export type WorkingRunListEntry<TRun extends WorkingRunListItemLike> = {
  run: TRun
  exiting: boolean
}

export type WorkingRunListDataAttribute =
  | 'data-contact-chat-active-runs'
  | 'data-unified-group-active-runs'
  | 'data-private-active-bot-runs'
  | 'data-anchored-agent-runs'

export type WorkingRunListSlotProps = {
  latestMessageKey?: string | null
  latestMessageBotId?: string | null
  allActiveRunIds?: ReadonlySet<string>
  queueOrderByRunId?: ReadonlyMap<string, number>
  listDataAttribute?: WorkingRunListDataAttribute
  listDataAttributeValue?: string
}

type WorkingRunListState<TRun extends WorkingRunListItemLike> = {
  resetKey: string
  runs: readonly TRun[]
  latestMessageKey: string | null
  latestMessageBotId: string | null
  prefersReducedMotion: boolean
  entries: WorkingRunListEntry<TRun>[]
}

type TrackedAnchoredRunKeysState = {
  resetKey: string
  keys: ReadonlySet<string>
}

/**
 * Keeps anchored trigger slots mounted through their collapse-out transition without mounting
 * idle slots on historical messages, and clears all retained keys immediately on scope change.
 */
export function useTrackedAnchoredRunKeys(
  resetKey: string,
  byTriggerMessageKey: ReadonlyMap<string, readonly unknown[]>
): ReadonlySet<string> {
  const [state, setState] = useState<TrackedAnchoredRunKeysState>(() => ({
    resetKey,
    keys: new Set(byTriggerMessageKey.keys())
  }))

  let current = state
  if (state.resetKey !== resetKey) {
    current = {
      resetKey,
      keys: new Set(byTriggerMessageKey.keys())
    }
    setState(current)
  } else {
    let missing = false
    for (const key of byTriggerMessageKey.keys()) {
      if (!state.keys.has(key)) {
        missing = true
        break
      }
    }
    if (missing) {
      const nextKeys = new Set(state.keys)
      for (const key of byTriggerMessageKey.keys()) {
        nextKeys.add(key)
      }
      current = { resetKey, keys: nextKeys }
      setState(current)
    }
  }

  return current.keys
}

export function reconcileWorkingRunListEntries<TRun extends WorkingRunListItemLike>({
  prevEntries,
  prevResetKey,
  prevLatestMessageKey,
  resetKey,
  runs,
  latestMessageKey,
  latestMessageBotId,
  allActiveRunIds,
  prefersReducedMotion
}: {
  prevEntries: readonly WorkingRunListEntry<TRun>[]
  prevResetKey: string
  prevLatestMessageKey: string | null
  resetKey: string
  runs: readonly TRun[]
  latestMessageKey: string | null
  latestMessageBotId: string | null
  allActiveRunIds?: ReadonlySet<string>
  prefersReducedMotion: boolean
}): WorkingRunListEntry<TRun>[] {
  if (prevResetKey !== resetKey) {
    return runs.map((run) => ({ run, exiting: false }))
  }

  const nextRunById = new Map<string, TRun>()
  for (const run of runs) {
    nextRunById.set(run.runId, run)
  }

  const prevActiveEntries = prevEntries.filter((entry) => !entry.exiting)
  const prevExitingCount = prevEntries.length - prevActiveEntries.length
  const singleActiveEntry =
    prevActiveEntries.length === 1 && prevExitingCount === 0 ? prevActiveEntries[0]! : null
  const isSingleRunAtomicSwap =
    singleActiveEntry !== null &&
    runs.length === 0 &&
    latestMessageKey !== null &&
    latestMessageKey !== prevLatestMessageKey &&
    latestMessageBotId !== null &&
    latestMessageBotId === singleActiveEntry.run.botId &&
    // Its open steps fold away instead: dropping a tall row at once would jerk the chat.
    !useOpenBotRunTraces.getState().runIds.has(singleActiveEntry.run.runId)

  const placedRunIds = new Set<string>()
  const nextEntries: WorkingRunListEntry<TRun>[] = []

  for (const entry of prevEntries) {
    const activeMatch = nextRunById.get(entry.run.runId)
    if (activeMatch) {
      placedRunIds.add(activeMatch.runId)
      nextEntries.push({ run: activeMatch, exiting: false })
      continue
    }
    if (entry.exiting) {
      if (!prefersReducedMotion && !allActiveRunIds?.has(entry.run.runId)) {
        nextEntries.push(entry)
      }
      continue
    }
    if (
      prefersReducedMotion ||
      isSingleRunAtomicSwap ||
      entry.run.state === 'offline' ||
      allActiveRunIds?.has(entry.run.runId)
    ) {
      continue
    }
    nextEntries.push({ run: entry.run, exiting: true })
  }

  for (const run of runs) {
    if (!placedRunIds.has(run.runId)) {
      nextEntries.push({ run, exiting: false })
    }
  }

  return nextEntries
}

export function ChatBotWorkingRunList<TRun extends WorkingRunListItemLike>({
  runs,
  resetKey,
  latestMessageKey = null,
  latestMessageBotId = null,
  allActiveRunIds,
  queueOrderByRunId,
  spacing = 'default',
  listDataAttribute,
  listDataAttributeValue = '',
  renderRun
}: {
  runs: readonly TRun[]
  resetKey: string
  latestMessageKey?: string | null
  latestMessageBotId?: string | null
  allActiveRunIds?: ReadonlySet<string>
  queueOrderByRunId?: ReadonlyMap<string, number>
  spacing?: 'default' | 'compact'
  listDataAttribute: WorkingRunListDataAttribute
  listDataAttributeValue?: string
  renderRun: (
    run: TRun,
    meta: { exiting: boolean; queueOrder: number | undefined }
  ) => React.JSX.Element
}): React.JSX.Element | null {
  const prefersReducedMotion = usePrefersReducedMotion()
  const timersRef = useRef<Map<string, number>>(new Map())

  const [snapshot, setSnapshot] = useState<WorkingRunListState<TRun>>(() => ({
    resetKey,
    runs,
    latestMessageKey,
    latestMessageBotId,
    prefersReducedMotion,
    entries: runs.map((run) => ({ run, exiting: false }))
  }))

  let current = snapshot
  if (
    snapshot.resetKey !== resetKey ||
    snapshot.runs !== runs ||
    snapshot.latestMessageKey !== latestMessageKey ||
    snapshot.latestMessageBotId !== latestMessageBotId ||
    snapshot.prefersReducedMotion !== prefersReducedMotion
  ) {
    const nextEntries = reconcileWorkingRunListEntries({
      prevEntries: snapshot.entries,
      prevResetKey: snapshot.resetKey,
      prevLatestMessageKey: snapshot.latestMessageKey,
      resetKey,
      runs,
      latestMessageKey,
      latestMessageBotId,
      allActiveRunIds,
      prefersReducedMotion
    })
    current = {
      resetKey,
      runs,
      latestMessageKey,
      latestMessageBotId,
      prefersReducedMotion,
      entries: nextEntries
    }
    setSnapshot(current)
  }

  const finishExit = useCallback((runId: string) => {
    const timer = timersRef.current.get(runId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersRef.current.delete(runId)
    }
    setSnapshot((prev) => {
      if (!prev.entries.some((entry) => entry.exiting && entry.run.runId === runId)) {
        return prev
      }
      return {
        ...prev,
        entries: prev.entries.filter((entry) => !(entry.exiting && entry.run.runId === runId))
      }
    })
  }, [])

  const exitingRunIdsKey = current.entries
    .filter((entry) => entry.exiting)
    .map((entry) => entry.run.runId)
    .join(',')

  useEffect(() => {
    const timers = timersRef.current
    const exitingIds = exitingRunIdsKey ? new Set(exitingRunIdsKey.split(',')) : new Set<string>()
    for (const [runId, timer] of timers) {
      if (!exitingIds.has(runId)) {
        window.clearTimeout(timer)
        timers.delete(runId)
      }
    }
    for (const runId of exitingIds) {
      if (!timers.has(runId)) {
        const timer = window.setTimeout(() => {
          finishExit(runId)
        }, WORKING_RUN_EXIT_DURATION_MS)
        timers.set(runId, timer)
      }
    }
  }, [exitingRunIdsKey, finishExit, resetKey])

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer)
      }
      timers.clear()
    }
  }, [])

  if (current.entries.length === 0) {
    return null
  }

  const localWorkingOrder = new Map<string, number>()
  if (!queueOrderByRunId) {
    let activeWorkingCount = 0
    for (const entry of current.entries) {
      if (!entry.exiting && entry.run.state !== 'offline') {
        activeWorkingCount += 1
        localWorkingOrder.set(entry.run.runId, activeWorkingCount)
      }
    }
  }
  const effectiveOrderMap = queueOrderByRunId ?? localWorkingOrder
  const showQueueOrder = effectiveOrderMap.size >= 2
  const hasAnyActive = current.entries.some((entry) => !entry.exiting)
  const allActiveOffline =
    hasAnyActive && current.entries.every((entry) => entry.exiting || entry.run.state === 'offline')
  const listAttr = { [listDataAttribute]: listDataAttributeValue }

  let seenActiveBefore = false

  return (
    <div
      {...listAttr}
      className={cn(
        'flex flex-col transition-[margin] duration-200 ease-out motion-reduce:transition-none',
        !hasAnyActive
          ? 'mt-0'
          : allActiveOffline && listDataAttribute === 'data-anchored-agent-runs'
            ? 'mt-1.5 first:mt-0'
            : spacing === 'compact'
              ? 'mt-3 first:mt-0'
              : 'mt-4 first:mt-0'
      )}
    >
      {current.entries.map((entry) => {
        const hasPrecedingActive = seenActiveBefore
        if (!entry.exiting) {
          seenActiveBefore = true
        }
        const queueOrder =
          showQueueOrder && !entry.exiting ? effectiveOrderMap.get(entry.run.runId) : undefined

        return (
          <div
            key={entry.run.runId}
            data-agent-run-item={entry.run.runId}
            data-agent-run-bot-id={entry.run.botId}
            data-agent-run-exiting={entry.exiting ? 'true' : undefined}
            aria-hidden={entry.exiting ? 'true' : undefined}
            onTransitionEnd={
              entry.exiting
                ? (event) => {
                    if (
                      event.target === event.currentTarget &&
                      event.propertyName === 'grid-template-rows'
                    ) {
                      finishExit(entry.run.runId)
                    }
                  }
                : undefined
            }
            className={cn(
              'grid transition-[grid-template-rows,opacity,transform,margin] duration-200 ease-out motion-reduce:transition-none',
              !entry.exiting &&
                hasPrecedingActive &&
                (allActiveOffline || spacing === 'compact' ? 'mt-2' : 'mt-4'),
              entry.exiting
                ? 'pointer-events-none mt-0 grid-rows-[0fr] -translate-y-1 opacity-0'
                : 'grid-rows-[1fr] translate-y-0 opacity-100'
            )}
          >
            <div className="min-h-0 overflow-hidden">
              {renderRun(entry.run, { exiting: entry.exiting, queueOrder })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
