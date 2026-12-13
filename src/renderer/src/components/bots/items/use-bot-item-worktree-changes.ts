import { useCallback, useMemo } from 'react'
import {
  openWorkspaceTerminalTab,
  openWorktreeCombinedDiff,
  summarizeWorktreeGitChanges
} from '@/lib/workspace/code-tools/open-workspace-code-tools'
import { useAppStore } from '@/store'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import type { AppState } from '@/store/types'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemLinkView } from '../../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useBotActivity } from '../use-bot-activity'

export type BotItemWorktreeChanges = {
  worktreeId: string | null
  worktreePath: string | null
  executionHostId: ExecutionHostId | null
  changedFileCount: number
  additions: number
  deletions: number
  hasDiff: boolean
  openItemDiff: (split?: boolean) => void
  openItemTerminal: () => void
}

const NO_DISPATCH_IDS: readonly string[] = []
const EMPTY_SNAPSHOT = '\u0000\u0000\u00000\u00000\u00000\u00000'

function findWorktreeIdForDispatchesInState(
  state: AppState,
  dispatchIds: readonly string[]
): string | null {
  if (dispatchIds.length === 0) {
    return null
  }
  const wanted = new Set(dispatchIds)
  for (const entry of state.agentStatusByPaneKey.values()) {
    const dispatchId = entry.orchestration?.dispatchId
    if (dispatchId && wanted.has(dispatchId) && entry.worktreeId) {
      return entry.worktreeId
    }
  }
  return null
}

function selectWorkerSnapshot(
  state: AppState,
  explicitWorktreeId: string | null,
  dispatchIds: readonly string[]
): string {
  const worktreeId = explicitWorktreeId ?? findWorktreeIdForDispatchesInState(state, dispatchIds)
  if (!worktreeId) {
    return EMPTY_SNAPSHOT
  }
  const worktree = findWorktreeById(state, worktreeId)
  if (!worktree) {
    return EMPTY_SNAPSHOT
  }
  const changes = summarizeWorktreeGitChanges(state, worktreeId)
  const hostId = worktree.hostId ?? 'local'
  return `${worktree.id}\u0000${worktree.path}\u0000${hostId}\u0000${changes.changedFileCount}\u0000${changes.additions}\u0000${changes.deletions}\u0000${Number(changes.hasDiff)}`
}

export function useWorkerWorktreeChanges(
  bot: Bot | null,
  dispatchIds: readonly string[],
  explicitWorktreeId: string | null = null
): BotItemWorktreeChanges {
  const needsActivityLookup = !explicitWorktreeId && dispatchIds.length > 0
  const activity = useBotActivity(needsActivityLookup ? bot : null)

  const activityWorktreeId = useMemo(() => {
    if (explicitWorktreeId) {
      return explicitWorktreeId
    }
    if (dispatchIds.length === 0 || activity.workers.length === 0) {
      return null
    }
    const wanted = new Set(dispatchIds)
    for (const row of activity.workers) {
      if (row.dispatchId && wanted.has(row.dispatchId)) {
        const candidate = row.workspaceId ?? row.worker?.worktreeId ?? null
        if (candidate) {
          return candidate
        }
      }
    }
    return null
  }, [activity.workers, dispatchIds, explicitWorktreeId])

  const snapshot = useAppStore((state) =>
    explicitWorktreeId === null && dispatchIds.length === 0
      ? EMPTY_SNAPSHOT
      : selectWorkerSnapshot(state, activityWorktreeId, dispatchIds)
  )

  const parsed = useMemo(() => {
    const [
      worktreeId,
      worktreePath,
      executionHostId,
      rawCount,
      rawAdditions,
      rawDeletions,
      rawHasDiff
    ] = snapshot.split('\u0000')
    if (!worktreeId || !worktreePath) {
      return {
        worktreeId: null,
        worktreePath: null,
        executionHostId: null,
        changedFileCount: 0,
        additions: 0,
        deletions: 0,
        hasDiff: false
      }
    }
    const resolvedHostId: ExecutionHostId =
      executionHostId &&
      (executionHostId.startsWith('ssh:') || executionHostId.startsWith('runtime:'))
        ? executionHostId.startsWith('ssh:')
          ? `ssh:${executionHostId.slice(4)}`
          : `runtime:${executionHostId.slice(8)}`
        : 'local'
    return {
      worktreeId,
      worktreePath,
      executionHostId: resolvedHostId,
      changedFileCount: Number(rawCount) || 0,
      additions: Number(rawAdditions) || 0,
      deletions: Number(rawDeletions) || 0,
      hasDiff: rawHasDiff === '1'
    }
  }, [snapshot])

  const openItemDiff = useCallback(
    (split = false): void => {
      if (!parsed.worktreeId || !parsed.worktreePath) {
        return
      }
      const state = useAppStore.getState()
      openWorktreeCombinedDiff({
        targetWorktreeId: parsed.worktreeId,
        targetWorktreePath: parsed.worktreePath,
        placementWorkspaceId: state.activeWorktreeId ?? parsed.worktreeId,
        splitRight: split
      })
    },
    [parsed.worktreeId, parsed.worktreePath]
  )

  const openItemTerminal = useCallback((): void => {
    if (!parsed.worktreeId) {
      return
    }
    openWorkspaceTerminalTab(parsed.worktreeId)
  }, [parsed.worktreeId])

  return {
    ...parsed,
    openItemDiff,
    openItemTerminal
  }
}

export function useBotItemWorktreeChanges(
  item: Pick<BotItem, 'links'>,
  bot: Bot | null = null
): BotItemWorktreeChanges {
  const { dispatchIds, prWorktreeId } = useMemo(() => {
    let foundPrWorktreeId: string | null = null
    const ids: string[] = []
    for (const link of item.links) {
      if (link.kind === 'pr') {
        if (!foundPrWorktreeId && link.pr?.shown && link.pr.worktreeId) {
          foundPrWorktreeId = link.pr.worktreeId
        }
        continue
      }
      if (link.kind !== 'dispatch') {
        continue
      }
      const dispatchLink: Extract<BotItemLinkView, { kind: 'dispatch' }> = link
      const primaryId = dispatchLink.latest ?? dispatchLink.ref
      if (primaryId && !ids.includes(primaryId)) {
        ids.push(primaryId)
      }
      if (dispatchLink.ref && !ids.includes(dispatchLink.ref)) {
        ids.push(dispatchLink.ref)
      }
      if (!foundPrWorktreeId && dispatchLink.pr?.shown && dispatchLink.pr.worktreeId) {
        foundPrWorktreeId = dispatchLink.pr.worktreeId
      }
    }
    return {
      dispatchIds: ids.length > 0 ? ids : NO_DISPATCH_IDS,
      prWorktreeId: foundPrWorktreeId
    }
  }, [item.links])

  return useWorkerWorktreeChanges(bot, dispatchIds, prWorktreeId)
}
