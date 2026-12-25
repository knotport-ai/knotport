// Renders unified group delegations inline inside `BotGroupChat` using `InlineDelegationBlock`.
import { useCallback, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { DelegationParticipantDisplay } from '../conversations/InlineDelegationBlock'
import { LiveInlineDelegationBlock } from '../conversations/LiveInlineDelegationBlock'
import { groupBotAvatarSrc } from './BotGroupMosaic'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'
import { useUnifiedGroups } from './use-unified-groups'

export function BotGroupDelegationList({
  placeGroup,
  bots
}: {
  placeGroup: BotGroup | undefined
  bots: readonly Bot[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const { accountId: viewerAccountId, groups: unifiedGroups } = useUnifiedGroups()
  const unifiedGroup = useMemo(
    () =>
      placeGroup
        ? (unifiedGroups.find(
            (g) => g.id === placeGroup.id || g.folderWorkspaceId === placeGroup.folderWorkspaceId
          ) ?? null)
        : null,
    [unifiedGroups, placeGroup]
  )
  const groupDelegations = useConversationDelegations(unifiedGroup?.id)

  const resolve = useCallback(
    (
      kind: 'person' | 'bot',
      acctId: string,
      botId: string | null
    ): DelegationParticipantDisplay => {
      if (kind === 'bot' && botId) {
        const botMember = unifiedGroup?.botMembers.find((b) => b.botId === botId)
        const localBot = bots.find((b) => b.id === botId)
        const ownerMember = unifiedGroup?.members.find((m) => m.accountId === acctId)
        return {
          kind: 'bot',
          id: botId,
          name: botMember?.displayName ?? localBot?.name ?? botId,
          avatarUrl: botMember ? groupBotAvatarSrc(botMember) : null,
          avatarSeed: botMember?.avatarDescriptor.seed ?? botId,
          ownerName: acctId === viewerAccountId ? null : (ownerMember?.displayName ?? null)
        }
      }
      const personMember = unifiedGroup?.members.find((m) => m.accountId === acctId)
      return {
        kind: 'person',
        id: acctId,
        name:
          acctId === viewerAccountId
            ? t('people.chat.you', 'You')
            : personMember?.displayName || acctId,
        avatarUrl: personMember?.avatarUrl ?? null
      }
    },
    [unifiedGroup, bots, viewerAccountId, t]
  )

  if (!viewerAccountId || groupDelegations.delegations.length === 0) {
    return null
  }

  return (
    <div data-bot-group-delegations="" className="space-y-4">
      {groupDelegations.delegations.map((delegation) => (
        <LiveInlineDelegationBlock
          key={delegation.id}
          delegation={delegation}
          viewerAccountId={viewerAccountId}
          sender={resolve(delegation.fromKind, delegation.fromAccountId, delegation.fromBotId)}
          receiver={resolve(delegation.toKind, delegation.toAccountId, delegation.toBotId)}
          passedFromBotName={
            delegation.passedFromBotId
              ? (unifiedGroup?.botMembers.find((b) => b.botId === delegation.passedFromBotId)
                  ?.displayName ?? delegation.passedFromBotId)
              : null
          }
          busy={groupDelegations.busyId === delegation.id}
          actions={groupDelegations.actions}
        />
      ))}
    </div>
  )
}
