import { useEffect, useMemo, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { remoteMemberKey } from '../../../../shared/bots/bot-group-mentions'
import type {
  BotMentionableByView,
  GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

// The members dialog's roster across computers: which hosts a room here can hold, and how a
// group's saved remote members map to and from the catalog's bots.

/** A room here can hold this computer's bots and paired computers' bots, never an SSH host's. */
export function mixable(hostId: ExecutionHostId): boolean {
  const parsed = parseRoutableExecutionHostId(hostId)
  return parsed?.kind === 'local' || parsed?.kind === 'runtime'
}

/** The catalog's bots, and any remote member of `group` it doesn't list (its computer is offline or
 *  no longer paired), drawn from what the room saved when it joined. */
export function withUnlistedMembers(bots: readonly Bot[], group: BotGroup | undefined): Bot[] {
  const listed = new Set(bots.map(botRefKey))
  const unlisted = (group?.remoteMembers ?? []).flatMap((member): Bot[] => {
    const hostId = `runtime:${member.environmentId}` as const
    return listed.has(botRefKey({ hostId, id: member.botId }))
      ? []
      : [
          stampBotHost(hostId, {
            id: member.botId,
            name: member.name,
            hostId: LOCAL_EXECUTION_HOST_ID,
            folder: member.botId,
            folderWorkspaceId: '',
            agent: member.agent,
            avatar: member.avatar,
            paused: false,
            notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
            members: [],
            slack: null,
            linear: null,
            github: null,
            chatSessionId: member.chatSessionId,
            createdAt: 0,
            updatedAt: 0
          })
        ]
  })
  return unlisted.length === 0 ? [...bots] : [...bots, ...unlisted]
}

/** A member's id in the group's speaking, as mentions name it: a bot on the group's computer by
 *  its id, one on a paired computer by its remote key. */
export function speakingMemberId(
  bot: Pick<Bot, 'id' | 'hostId'>,
  group: Pick<BotGroup, 'hostId'>
): string {
  const parsed = parseRoutableExecutionHostId(bot.hostId)
  return bot.hostId !== group.hostId && parsed?.kind === 'runtime'
    ? remoteMemberKey({ environmentId: parsed.environmentId, botId: bot.id })
    : bot.id
}

/** The group's members by host-qualified key, local ones first as saved, then remote ones. */
export function groupMemberKeys(group: BotGroup): string[] {
  return [
    ...group.members.map((member) => botRefKey({ hostId: group.hostId, id: member.botId })),
    ...(group.remoteMembers ?? []).map((member) =>
      botRefKey({ hostId: `runtime:${member.environmentId}`, id: member.botId })
    )
  ]
}

/** The picked bots on paired computers, as the room here saves them. A member whose computer is
 *  offline isn't listed; it stays unless unpicked, so an edit never drops it silently. */
export function remoteRoster(
  order: readonly string[],
  allBots: readonly Bot[],
  group: BotGroup | undefined
) {
  return order.flatMap((key) => {
    const bot = allBots.find((entry) => botRefKey(entry) === key)
    const parsed = parseRoutableExecutionHostId(bot?.hostId)
    if (bot && parsed?.kind === 'runtime') {
      // Questions go to the bot's own Home Chat, so one that never chatted has nowhere to take them.
      if (!bot.chatSessionId) {
        throw new Error(
          translate(
            'bots.groups.remoteNeedsChat',
            'Open a chat with {{name}} once, then add it to the group.',
            { name: bot.name }
          )
        )
      }
      return [
        {
          environmentId: parsed.environmentId,
          botId: bot.id,
          chatSessionId: bot.chatSessionId,
          name: bot.name,
          avatar: bot.avatar,
          agent: bot.agent
        }
      ]
    }
    const kept = bot
      ? undefined
      : group?.remoteMembers?.find(
          (member) =>
            botRefKey({ hostId: `runtime:${member.environmentId}`, id: member.botId }) === key
        )
    return kept
      ? [(({ computer: _computer, joinedAfter: _joinedAfter, ...rest }) => rest)(kept)]
      : []
  })
}

export function initialGroupMentionable(
  unifiedGroup?: GroupConversationView
): Record<string, BotMentionableByView> {
  const out: Record<string, BotMentionableByView> = {}
  unifiedGroup?.botMembers.forEach((bm) => {
    if (bm.membershipState === 'active') {
      out[bm.botId] = bm.mentionableBy
    }
  })
  return out
}

export function reconcileLiveSelection<T>(
  current: readonly T[],
  prevInitial: readonly T[],
  nextInitial: readonly T[]
): T[] {
  const prevSet = new Set(prevInitial)
  const nextSet = new Set(nextInitial)
  const kept = current.filter((item) => !prevSet.has(item) || nextSet.has(item))
  const keptSet = new Set(kept)
  for (const item of nextInitial) {
    if (!prevSet.has(item) && !keptSet.has(item)) {
      kept.push(item)
      keptSet.add(item)
    }
  }
  return kept
}

export function useLiveGroupDialogSelection(args: {
  unifiedGroup?: GroupConversationView
  group?: BotGroup
  initialPersonIds?: readonly AccountId[]
  selfAccountId: AccountId | null
  allBots: readonly Bot[]
}) {
  const { unifiedGroup, group, initialPersonIds, selfAccountId, allBots } = args
  const initialPeople = useMemo<AccountId[]>(
    () =>
      unifiedGroup
        ? unifiedGroup.members
            .filter((m) => m.membershipState === 'active' && m.accountId !== selfAccountId)
            .map((m) => m.accountId)
        : [...(initialPersonIds ?? [])],
    [unifiedGroup, initialPersonIds, selfAccountId]
  )
  const savedKeys = useMemo(() => {
    if (!unifiedGroup) {
      return group ? groupMemberKeys(group) : []
    }
    return unifiedGroup.botMembers
      .filter((b) => b.membershipState === 'active' && b.ownerAccountId === selfAccountId)
      .flatMap((bm) => {
        const found = allBots.find((b) => b.id === bm.botId)
        return found ? [botRefKey(found)] : []
      })
  }, [group, unifiedGroup, allBots, selfAccountId])
  const initialMentionable = useMemo(() => initialGroupMentionable(unifiedGroup), [unifiedGroup])
  const [selectedPeople, setSelectedPeople] = useState<AccountId[]>(initialPeople)
  const [selected, setSelected] = useState<string[]>(savedKeys)
  const [mentionableByBotId, setMentionableByBotId] =
    useState<Record<string, BotMentionableByView>>(initialMentionable)
  const prevRef = useRef({ initialPeople, savedKeys })
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { initialPeople, savedKeys }
    if (!unifiedGroup) {
      return
    }
    setSelectedPeople((curr) => reconcileLiveSelection(curr, prev.initialPeople, initialPeople))
    setSelected((curr) => reconcileLiveSelection(curr, prev.savedKeys, savedKeys))
    setMentionableByBotId((curr) => ({ ...initialMentionable, ...curr }))
  }, [unifiedGroup, initialPeople, savedKeys, initialMentionable])
  return {
    initialPeople,
    savedKeys,
    initialMentionable,
    selectedPeople,
    setSelectedPeople,
    selected,
    setSelected,
    mentionableByBotId,
    setMentionableByBotId
  }
}
