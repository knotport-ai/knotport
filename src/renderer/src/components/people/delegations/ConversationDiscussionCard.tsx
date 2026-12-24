// Gives a discussion card its live run, turns and controls, for a direct chat and a group alike.
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { useChatAgentRuns } from '../use-chat-agent-runs'
import { useComposerBotMention } from '../../conversations/composer-bot-mention'
import { BotIdSchema } from '../../../../../shared/conversations/chat-view'
import { CompactDiscussionCard } from './CompactDiscussionCard'
import { discussionPairOf } from './discussion-status'
import { useDiscussionCardExpansion } from './discussion-card-expansion'
import { InlineDiscussionCard } from './InlineDiscussionCard'
import { useDiscussionActor, useDiscussionControls } from './use-discussion-controls'
import { useDiscussionTurns } from './use-discussion-turns'

export type ConversationDiscussionCardProps = {
  delegation: DelegationView
  number: number
  kind: 'direct' | 'group'
  viewerAccountId: AccountId
  viewerIsGroupAdmin?: boolean
  personName: (accountId: AccountId) => string
  botDisplay: (botId: string, ownerAccountId: AccountId) => DelegationParticipantDisplay
}

export function ConversationDiscussionCard({
  delegation,
  number,
  kind,
  viewerAccountId,
  viewerIsGroupAdmin = false,
  personName,
  botDisplay
}: ConversationDiscussionCardProps): React.JSX.Element | null {
  const [expanded, setExpanded] = useDiscussionCardExpansion(
    delegation.conversationId,
    delegation.id
  )
  // From revision 2 the card is one line of status; the turns are read in the side panel.
  const compact = (delegation.discussion?.revision ?? 1) >= 2
  const turns = useDiscussionTurns(delegation, kind, expanded && !compact)
  const { busy, actions } = useDiscussionControls(delegation, personName(viewerAccountId))
  const mentionBot = useComposerBotMention(delegation.conversationId)
  const actorAccountId = useDiscussionActor(delegation)
  const runs = useChatAgentRuns(delegation.conversationId)
  const { discussion, fromBotId, toBotId } = delegation
  if (!discussion || !fromBotId || !toBotId) {
    return null
  }
  const sender = botDisplay(fromBotId, delegation.fromAccountId)
  const receiver = botDisplay(toBotId, delegation.toAccountId)
  const ownBot =
    viewerAccountId === delegation.fromAccountId
      ? sender
      : viewerAccountId === delegation.toAccountId
        ? receiver
        : null
  // Every turn runs on the message before it: the card's own, then the last turn.
  const trigger = discussion.lastTurnMessageId ?? delegation.originMessageId
  const run = runs.find(
    ({ botId, triggerMessageId }) =>
      botId === discussion.nextSpeakerBotId && triggerMessageId === trigger
  )
  const pair = discussionPairOf(delegation, {
    bot: (botId) => (botId === sender.id ? sender : receiver).name,
    person: personName
  })
  const actor = actorAccountId
    ? { accountId: actorAccountId, name: personName(actorAccountId) }
    : null
  if (compact) {
    return (
      <div className="py-1.5">
        <CompactDiscussionCard
          delegation={delegation}
          discussion={discussion}
          number={number}
          viewerAccountId={viewerAccountId}
          sender={sender}
          receiver={receiver}
          pair={pair}
          actor={actor}
          botStepLabel={run?.stepLabel ?? null}
          botStartedAt={run?.startedAt ?? null}
        />
      </div>
    )
  }
  return (
    <div className="py-1.5">
      <InlineDiscussionCard
        delegation={delegation}
        number={number}
        discussion={discussion}
        viewerAccountId={viewerAccountId}
        viewerIsGroupAdmin={viewerIsGroupAdmin}
        sender={sender}
        receiver={receiver}
        pair={pair}
        actor={actor}
        botStepLabel={run?.stepLabel ?? null}
        botStartedAt={run?.startedAt ?? null}
        botOffline={run?.state === 'offline'}
        busy={busy}
        expanded={expanded}
        onExpandedChange={setExpanded}
        turns={turns}
        actions={{
          ...actions,
          ...(ownBot && mentionBot
            ? {
                onRequestChanges: () =>
                  mentionBot({ botId: BotIdSchema.parse(ownBot.id), name: ownBot.name })
              }
            : {})
        }}
      />
    </div>
  )
}
