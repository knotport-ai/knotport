// Live Bot progress rows and bot reply presentation helpers for 1:1 DMs.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { applyEffectiveAgentRunStates } from '../../../../shared/conversations/agent-run-state'
import type {
  ActiveAgentRunView,
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import { filterAgentRunsForThread } from '../conversations/message-actions/message-quote-model'
import { useChatAgentRuns, useChatEndedAgentRuns } from './use-chat-agent-runs'
import { useReconciledAgentRuns } from './use-reconciled-agent-runs'
import type { AccountId } from '../../../../shared/conversations/people'
import { sharedBotRunInspection } from '../bots/shared-bot-session-inspector'
import { ChatBotWorkingRow } from './ChatBotWorkingRow'
import { ChatBotWorkingRunList, type WorkingRunListSlotProps } from './ChatBotWorkingRunList'
import { StopAgentRunButton } from './StopAgentRunButton'
import {
  isDirectSystemNotice,
  renderDirectBotAvatar,
  resolveDirectBotBadge,
  resolveDirectBotMessageMeta,
  resolveRemoteBotAvatarSrc
} from './ContactChatSystemNotice'
import type { ContactView } from './people-view-model'

export { isDirectSystemNotice, resolveDirectBotMessageMeta }

export function useDirectChatReconciledAgentRuns(args: {
  chatKey: string
  conversation: DirectConversationView | null
  activeThreadId: string | null
  allMessages: readonly MessageView[]
  visibleMessages: readonly MessageView[]
}): readonly ActiveAgentRunView[] {
  const rawActiveRuns = useChatAgentRuns(args.conversation?.id)
  const endedRuns = useChatEndedAgentRuns(args.conversation?.id)
  const threadScopedRawRuns = useMemo(
    () =>
      applyEffectiveAgentRunStates(
        filterAgentRunsForThread(rawActiveRuns, args.activeThreadId, args.allMessages),
        args.conversation?.botMembers
      ),
    [args.activeThreadId, args.allMessages, args.conversation?.botMembers, rawActiveRuns]
  )
  const threadScopedEndedRuns = useMemo(
    () => filterAgentRunsForThread(endedRuns, args.activeThreadId, args.allMessages),
    [args.activeThreadId, args.allMessages, endedRuns]
  )
  return useReconciledAgentRuns(
    args.activeThreadId
      ? `${args.conversation?.id ?? args.chatKey}:thread:${args.activeThreadId}`
      : (args.conversation?.id ?? args.chatKey),
    threadScopedRawRuns,
    args.visibleMessages,
    threadScopedEndedRuns
  )
}

export function resolveDirectBotReplyBotId(message: MessageView): string | null {
  return message.senderKind === 'bot' &&
    !isDirectSystemNotice(message) &&
    message.kind !== 'delegation'
    ? (message.senderBotId ?? null)
    : null
}

function ContactChatActiveRunRow({
  run,
  botMember,
  localBot,
  accountId,
  person,
  queueOrder,
  offlineAlign = 'default'
}: {
  run: ActiveAgentRunView
  botMember: NonNullable<DirectConversationView['botMembers']>[number] | undefined
  localBot: Bot | undefined
  accountId: AccountId
  person: ContactView
  queueOrder?: number
  offlineAlign?: 'default' | 'bubble' | 'right'
}): React.JSX.Element {
  const t = useTranslate()
  const botName = botMember?.displayName ?? localBot?.name ?? run.botId
  const isOwnOwner = run.ownerAccountId === accountId || (!botMember && Boolean(localBot))
  const ownerName = isOwnOwner
    ? t('people.chat.you', 'You')
    : run.ownerAccountId === person.id
      ? person.name
      : run.ownerAccountId
  const senderBadge = resolveDirectBotBadge(
    run.ownerAccountId,
    Boolean(localBot),
    accountId,
    person,
    t
  )
  const avatar = renderDirectBotAvatar(
    localBot,
    resolveRemoteBotAvatarSrc(botMember, localBot, run.botId),
    botName,
    run.state === 'working' ? 'working' : 'idle'
  )
  return (
    <ChatBotWorkingRow
      botId={run.botId}
      botName={botName}
      ownerName={ownerName}
      isOwnOwner={isOwnOwner}
      senderBadge={senderBadge}
      queueOrder={queueOrder}
      avatar={avatar}
      state={run.state}
      startedAt={run.startedAt}
      stepLabel={run.stepLabel}
      offlineAlign={offlineAlign}
      runId={run.runId}
      inspectBot={sharedBotRunInspection(run.ownerAccountId === accountId, localBot)}
      stopControl={
        <StopAgentRunButton
          run={run}
          botName={botName}
          quiet={run.state !== 'offline'}
          labelled={run.state !== 'offline' && run.ownerAccountId === accountId}
        />
      }
    />
  )
}

export function ContactChatActiveRuns({
  activeRuns,
  resetKey,
  offlineAlign = 'default',
  conversation,
  ownBots,
  accountId,
  person,
  ...slotProps
}: WorkingRunListSlotProps & {
  activeRuns: readonly ActiveAgentRunView[]
  resetKey?: string
  offlineAlign?: 'default' | 'bubble' | 'right'
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
}): React.JSX.Element | null {
  return (
    <ChatBotWorkingRunList
      {...slotProps}
      runs={activeRuns}
      resetKey={resetKey ?? conversation?.id ?? person.id}
      listDataAttribute={slotProps.listDataAttribute ?? 'data-contact-chat-active-runs'}
      renderRun={(run, { queueOrder }) => (
        <ContactChatActiveRunRow
          run={run}
          botMember={conversation?.botMembers?.find((b) => b.botId === run.botId)}
          localBot={ownBots.find((b) => b.id === run.botId)}
          accountId={accountId}
          person={person}
          queueOrder={queueOrder}
          offlineAlign={offlineAlign}
        />
      )}
    />
  )
}
