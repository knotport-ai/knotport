import { useMemo, useSyncExternalStore } from 'react'
import { useBots } from '@/lib/bot-catalog'
import {
  readBotHostListed,
  readBotHostListFailed,
  readBotHostState,
  readHostBots,
  readLiveBotHostIds,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { groupMemberKeys } from './bot-group-members-dialog-roster'

const NO_BOTS: readonly Bot[] = []

/** The group's members; a paired computer's only while connected (its stale read can't be paged), or while it owns the open item (`heldKey`). */
export function useBotGroupMembers(
  group: BotGroup | null,
  heldKey: string | null = null
): readonly Bot[] {
  const bots = useBots(group !== null)
  const live = useSyncExternalStore(subscribeToBotChanges, readLiveBotHostIds, readLiveBotHostIds)
  return useMemo(() => {
    if (!group) {
      return NO_BOTS
    }
    const byKey = new Map(bots.map((bot) => [botRefKey(bot), bot]))
    return groupMemberKeys(group).flatMap((key) => {
      const bot = byKey.get(key)
      return bot && (bot.hostId === group.hostId || key === heldKey || live.includes(bot.hostId))
        ? [bot]
        : []
    })
  }, [group, bots, live, heldKey])
}

/**
 * Where the group's members stand. `none`: it has none to show: it saves none, or the lists they're on
 * answered without them. `shown`: some are read and no member still unread is on a computer reading its
 * bots; `partial`: some are read while one still unread is on a computer that is, so a count isn't
 * known yet.
 * Otherwise it saves members none of whose records is read yet: `reading` while a computer they're on is
 * still reading its bots, `unavailable` once none is and one's list was refused or its computer is away.
 */
export type BotGroupMembersState = 'none' | 'shown' | 'partial' | 'reading' | 'unavailable'

/** Whether the host's bot list may still bring a member: it is being read, or is about to be. */
function stillReading(hostId: ExecutionHostId): boolean {
  const state = readBotHostState(hostId)
  if (state === null) {
    // This computer lists bots from the start, before its first listing is published.
    return hostId === LOCAL_EXECUTION_HOST_ID
  }
  return state !== 'offline' && !readBotHostListed(hostId) && !readBotHostListFailed(hostId)
}

/** The saved members, local and remote, whose records aren't among those read. */
function unreadMembers(
  group: BotGroup | null,
  members: readonly Bot[]
): { hostId: ExecutionHostId; id: string }[] {
  if (!group) {
    return []
  }
  const read = new Set(members.map((bot) => botRefKey({ hostId: bot.hostId, id: bot.id })))
  return [
    ...group.members.map((member) => ({ hostId: group.hostId, id: member.botId })),
    ...(group.remoteMembers ?? []).map((member) => ({
      hostId: toRuntimeExecutionHostId(member.environmentId),
      id: member.botId
    }))
  ].filter((ref) => !read.has(botRefKey(ref)))
}

/** Whether the member's computer answered its list without it. One still on that list, hidden only
 *  while its computer is away, is not gone. */
function leftOutOfAnsweredList(ref: { hostId: ExecutionHostId; id: string }): boolean {
  return readBotHostListed(ref.hostId) && !readHostBots(ref.hostId).some((bot) => bot.id === ref.id)
}

/** Unread members a list can still bring, or that are hidden while their computer is away. */
function unsettledMembers(
  group: BotGroup | null,
  members: readonly Bot[]
): { hostId: ExecutionHostId; id: string }[] {
  return unreadMembers(group, members).filter((ref) => !leftOutOfAnsweredList(ref))
}

/**
 * The computer the first unsettled member is on, when every one is on a computer that isn't
 * connected: a retry reads only connected computers, so it can't read them.
 */
export function useBotGroupMembersAwayHost(
  group: BotGroup | null,
  members: readonly Bot[]
): ExecutionHostId | null {
  return useSyncExternalStore(subscribeToBotChanges, () => {
    const unsettled = unsettledMembers(group, members)
    return unsettled.length > 0 && unsettled.every((ref) => readBotHostState(ref.hostId) !== 'live')
      ? unsettled[0].hostId
      : null
  })
}

/** Decided from the saved local and remote member keys, never from the bots read so far. */
export function useBotGroupMembersState(
  group: BotGroup | null,
  members: readonly Bot[]
): BotGroupMembersState {
  // Only a saved member not read yet waits: a computer still reading can't change one already shown.
  const unread = useSyncExternalStore(subscribeToBotChanges, () => {
    const unsettled = unsettledMembers(group, members)
    return unsettled.some((ref) => stillReading(ref.hostId))
      ? 'reading'
      : unsettled.length > 0
        ? 'unavailable'
        : 'gone'
  })
  if (!group || groupMemberKeys(group).length === 0) {
    return 'none'
  }
  if (members.length > 0) {
    return unread === 'reading' ? 'partial' : 'shown'
  }
  // Lists that answered without the saved members say the group has none to show, as an empty one.
  return unread === 'gone' ? 'none' : unread
}
