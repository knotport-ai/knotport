// The desktop's own view of a bot's nested workspaces: which is open, and which have an agent at work.
import { useMemo } from 'react'
import { getSharedWorktreeAgentRowsSelector } from '@/components/sidebar/workspace-card/activity/worktree-agent-rows-projection'
import { selectIsSleepingWorktree } from '@/components/sidebar/workspace-actions/sleep/use-worktree-sleep-state'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { BotWorkspaceNesting } from '../../../../shared/bots/bot-chat-lines'
import { botLineLanes } from '../../../../shared/bots/bot-line-lanes'
import { isBotAgentAtWork } from '../../../../shared/bots/bot-live-agent'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import { getActiveSidebarWorkspaceId } from '../../../../shared/workspace/identity/workspace-scope'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

/** The workspace a bot's lines mark open. Full-page Tasks and Activity views have none, as in
 *  AttachedWorktreeCards. */
export function useActiveBotWorkspace(): ActiveSidebarWorkspace {
  const worktreeId = useAppStore((s) =>
    s.activeView === 'tasks' || s.activeView === 'activity'
      ? null
      : getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
  )
  const hostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  return useMemo(() => ({ worktreeId, hostId }), [worktreeId, hostId])
}

/** An agent works or waits in this host's copy of the workspace alone. A stale row whose terminal is
 *  gone reads idle. */
function selectHasAgentAtWork(s: AppState, { id, hostId }: Worktree, now: number): boolean {
  return getSharedWorktreeAgentRowsSelector(
    id,
    hostId
  )(s).some(({ entry, state }) => state !== 'idle' && isBotAgentAtWork(entry, now, true))
}

/** The bot's workspaces without its sleeping ones while the list hides those. The open line stays, and
 *  one with an agent at work anywhere under it, which only its branch can show. */
export function useAwakeBotWorkspaces(
  ordered: Worktree[],
  activeLine: Worktree | undefined,
  childrenByParentIdentity: ReadonlyMap<string, Worktree[]>
): Worktree[] {
  const hideSleeping = useAppStore((s) => s.botSidebarView.hideSleepingWorkers)
  // Joined keys keep the selector's result stable between unrelated store writes.
  const sleepingKey = useAppStore((s) => {
    if (!hideSleeping) {
      return ''
    }
    const now = Date.now()
    const childrenOf = (line: Worktree) =>
      childrenByParentIdentity.get(getWorktreeHostIdentity(line)) ?? []
    return ordered
      .filter(
        (worktree) =>
          worktree !== activeLine &&
          selectIsSleepingWorktree(s, worktree.id) &&
          !botLineLanes(worktree, childrenOf, getWorktreeHostIdentity).some((line) =>
            selectHasAgentAtWork(s, line, now)
          )
      )
      .map(getWorktreeHostIdentity)
      .join('\n')
  })
  return useMemo(() => {
    if (!sleepingKey) {
      return ordered
    }
    const sleeping = new Set(sleepingKey.split('\n'))
    return ordered.filter((worktree) => !sleeping.has(getWorktreeHostIdentity(worktree)))
  }, [ordered, sleepingKey])
}

/** How a bot's workspaces nest, for `buildBotSidebarTree`; the same object while nothing in it changes. */
export function useBotWorkspaceNesting(
  childrenByParentIdentity: ReadonlyMap<string, Worktree[]>,
  botHostId: ExecutionHostId
): BotWorkspaceNesting<Worktree> {
  const nested = useMemo(
    () => [...childrenByParentIdentity.values()].flat(),
    [childrenByParentIdentity]
  )
  const liveKey = useAppStore((s) => {
    const now = Date.now()
    return nested
      .filter((line) => selectHasAgentAtWork(s, line, now))
      .map(getWorktreeHostIdentity)
      .join('\n')
  })
  return useMemo(() => {
    const live = new Set(liveKey.split('\n'))
    return {
      childrenOf: (line) => childrenByParentIdentity.get(getWorktreeHostIdentity(line)) ?? [],
      identityOf: getWorktreeHostIdentity,
      hosts: { bot: botHostId, of: ({ hostId }) => hostId },
      hasLiveAgent: (line) => live.has(getWorktreeHostIdentity(line))
    }
  }, [childrenByParentIdentity, botHostId, liveKey])
}
