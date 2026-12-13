import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import type { BotGroupRoomRow } from '../../../../../shared/bots/bot-group-room-order'
import { useConversationDelegations } from '../../conversations/use-conversation-delegations'
import { useUnifiedGroups } from '../use-unified-groups'
import { extractBotGroupRailItems } from './bot-group-message-rail-items'
import { useGroupMessageRail, type GroupMessageRailState } from './use-group-message-rail'

export function useBotGroupRail({
  placeGroup,
  group,
  bots,
  messages,
  scrollRef,
  onBeforeScroll
}: {
  placeGroup: BotGroup | undefined
  group: BotGroup | undefined
  bots: readonly Bot[]
  messages: readonly BotGroupRoomRow[]
  scrollRef: React.RefObject<HTMLDivElement | null>
  onBeforeScroll?: () => void
}): GroupMessageRailState {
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
  const groupDelegations = useConversationDelegations(unifiedGroup?.id)
  const viewerDisplayName =
    (viewerAccountId
      ? unifiedGroup?.members.find((member) => member.accountId === viewerAccountId)?.displayName
      : undefined) || t('people.chat.you', 'You')

  const items = useMemo(
    () =>
      extractBotGroupRailItems({
        group,
        bots,
        messages,
        delegations: groupDelegations.delegations,
        viewerAccountId,
        viewerDisplayName,
        groupMembers: unifiedGroup?.members ?? []
      }),
    [
      group,
      bots,
      messages,
      groupDelegations.delegations,
      viewerAccountId,
      viewerDisplayName,
      unifiedGroup?.members
    ]
  )

  return useGroupMessageRail({ scrollRef, items, onBeforeScroll })
}
