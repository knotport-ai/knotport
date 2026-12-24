import { useMemo, type ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotGroupRoomRow } from '../../../../shared/bots/bot-group-room-order'
import { botGroupTimelineItems } from '../conversations/timeline/bot-group-timeline-items'
import { timelineSenderAvatars } from '../conversations/timeline/timeline-sender-avatars'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'
import type { TimelineItem } from '../native-chat/viewport/timeline/timeline-item'
import { personFaceOf } from './BotGroupMosaic'
import { useUnifiedGroups } from './use-unified-groups'

/** A bot group room's timeline and the faces it names. */
export function useBotGroupTimeline(
  placeGroup: BotGroup | undefined,
  bots: readonly Bot[],
  messages: readonly BotGroupRoomRow[]
): { items: readonly TimelineItem[]; avatars: ReadonlyMap<string, ReactNode> } {
  const t = useTranslate()
  const { accountId: viewerAccountId, groups: unifiedGroups } = useUnifiedGroups()
  const unifiedGroup = useMemo(
    () =>
      placeGroup
        ? (unifiedGroups.find(
            (candidate) =>
              candidate.id === placeGroup.id ||
              candidate.folderWorkspaceId === placeGroup.folderWorkspaceId
          ) ?? null)
        : null,
    [unifiedGroups, placeGroup]
  )
  const { delegations } = useConversationDelegations(unifiedGroup?.id)
  const items = useMemo(() => {
    const nameOf = (accountId: string | null): string | undefined =>
      unifiedGroup?.members.find((member) => member.accountId === accountId)?.displayName
    return botGroupTimelineItems({
      messages,
      // Without an account the room draws no delegation cards.
      delegations: viewerAccountId ? delegations : [],
      viewerAccountId,
      viewerName: nameOf(viewerAccountId) || t('people.chat.you', 'You'),
      personName: (accountId) => nameOf(accountId) || accountId,
      botName: (botId) =>
        unifiedGroup?.botMembers.find((bot) => bot.botId === botId)?.displayName ??
        bots.find((bot) => bot.id === botId)?.name ??
        botId
    })
  }, [bots, delegations, messages, t, unifiedGroup, viewerAccountId])
  const avatars = useMemo(() => {
    const members = unifiedGroup?.members ?? []
    const viewer = members.find((member) => member.accountId === viewerAccountId)
    return timelineSenderAvatars(items, {
      people: [
        ...members.map((member) => ({
          id: member.accountId,
          face: personFaceOf(member.accountId, member.avatarUrl)
        })),
        {
          id: 'owner',
          face: personFaceOf(viewerAccountId ?? 'owner', viewer?.avatarUrl ?? null)
        }
      ],
      botMembers: unifiedGroup?.botMembers,
      localBots: bots
    })
  }, [bots, items, unifiedGroup, viewerAccountId])
  return { items, avatars }
}
