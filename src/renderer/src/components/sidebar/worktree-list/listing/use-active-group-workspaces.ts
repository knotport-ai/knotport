import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { shallow } from 'zustand/shallow'
import { chatTreeRead } from '@/components/bots/use-bot-chat-tree'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { botGroupRoomMembers } from '../../../../../../shared/bots/bot-group'
import { parseExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { ActiveGroupWorkspace } from '../../../../../../shared/sidebar-list/sections/active-group-workspaces'
import { composeWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'

const EMPTY: ReadonlyMap<string, ActiveGroupWorkspace> = new Map()
const getEmpty = () => EMPTY

type GroupWatch = {
  bot: BotRef
  key: string
  lanes: ReadonlyMap<string, ActiveGroupWorkspace>
}

function createWorkspaceSnapshot(inputs: readonly GroupWatch[]) {
  let previousReads: unknown[] = []
  let previous = EMPTY
  return () => {
    const reads = inputs.map(({ key }) => chatTreeRead.snapshot(key))
    if (shallow(previousReads, reads)) {
      return previous
    }
    previousReads = reads
    const next = new Map<string, ActiveGroupWorkspace>()
    inputs.forEach(({ bot, lanes }, index) => {
      for (const group of reads[index]?.groups ?? []) {
        const lane = lanes.get(group.groupId)
        if (!lane) {
          continue
        }
        for (const workspace of group.workingWorkspaces ?? []) {
          const hostId = workspace.hostId ? parseExecutionHostId(workspace.hostId)?.id : bot.hostId
          if (hostId) {
            const identity = composeWorktreeHostIdentity(hostId, workspace.id)
            const existing = next.get(identity)
            if (!existing || lane.key < existing.key) {
              next.set(identity, lane)
            }
          }
        }
      }
    })
    if (!shallow(previous, next)) {
      previous = next
    }
    return previous
  }
}

export function useActiveGroupWorkspaces(projectView: boolean) {
  const botsEnabled = useBotsEnabled()
  const groups = useBotGroups(projectView && botsEnabled)
  const bots = useBots(projectView && botsEnabled && groups.length > 0)
  const inputs = useMemo(() => {
    const groupByMember = new Map<string, Map<string, ActiveGroupWorkspace>>()
    for (const group of groups) {
      const lane: ActiveGroupWorkspace = {
        key: `group-work:${botRefKey(group)}`,
        groupId: group.id,
        hostId: group.hostId,
        name: group.name
      }
      for (const member of botGroupRoomMembers(group).flat()) {
        const memberKey = botRefKey({ id: member.botId, hostId: group.hostId })
        const byGroup = groupByMember.get(memberKey) ?? new Map()
        byGroup.set(group.id, lane)
        groupByMember.set(memberKey, byGroup)
      }
    }
    return bots.flatMap((bot) => {
      const key = botRefKey(bot)
      const lanes = groupByMember.get(key)
      return lanes ? [{ bot, key, lanes }] : []
    })
  }, [bots, groups])

  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = inputs.map(({ bot }) => {
        const stop = chatTreeRead.subscribe(bot, listener)
        let missed = false
        const refresh = () => chatTreeRead.request(bot)
        const stopNotices = onBotsChanged(
          () => {
            if (document.visibilityState === 'visible') {
              refresh()
            } else {
              missed = true
            }
          },
          bot.hostId,
          { botId: bot.id, kinds: chatTreeRead.kinds }
        )
        const onVisible = () => {
          if (missed && document.visibilityState === 'visible') {
            missed = false
            refresh()
          }
        }
        document.addEventListener('visibilitychange', onVisible)
        refresh()
        return () => {
          stop()
          stopNotices()
          document.removeEventListener('visibilitychange', onVisible)
        }
      })
      return () => stops.forEach((stop) => stop())
    },
    [inputs]
  )
  const getSnapshot = useMemo(() => createWorkspaceSnapshot(inputs), [inputs])
  return useSyncExternalStore(subscribe, getSnapshot, getEmpty)
}
