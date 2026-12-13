import { CircleCheck, CircleDot, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import {
  ConversationIdSchema,
  type ActiveAgentRunView,
  type ConversationId,
  type EndedAgentRunView,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import { useUnifiedGroupChat } from '../bots/use-unified-group-chat'
import { PersonAvatar } from '../people/PersonAvatar'
import { useChatAgentRuns, useChatEndedAgentRuns } from '../people/use-chat-agent-runs'
import type { SpaceMember, SpaceSummary } from './shared-spaces-model'
import { activityTime } from './shared-spaces-labels'
import { SpaceEmptyLine, SpaceIconTile, SpaceRow, SpaceSectionTitle } from './space-rows'

const RECENT_MESSAGE_COUNT = 8

function senderName(
  message: MessageView,
  group: GroupConversationView | null,
  members: readonly SpaceMember[]
): string {
  if (message.senderBotId) {
    const bot = group?.botMembers.find((entry) => entry.botId === message.senderBotId)
    if (bot) {
      return bot.displayName
    }
  }
  return (
    members.find((member) => member.accountId === message.senderId)?.displayName ||
    (group?.members.find((member) => member.accountId === message.senderId)?.displayName ??
      message.senderId)
  )
}

function useOpenSpaceConversation(
  space: SpaceSummary,
  viewerAccountId: AccountId | null,
  members: readonly SpaceMember[]
): (() => void) | null {
  const openGroupChat = useAppStore((state) => state.openGroupChat)
  const openContactChat = useAppStore((state) => state.openContactChat)
  if (!viewerAccountId) {
    return null
  }
  if (space.kind === 'group') {
    const conversationId = ConversationIdSchema.safeParse(space.conversationId)
    return conversationId.success
      ? () => openGroupChat({ accountId: viewerAccountId, conversationId: conversationId.data })
      : null
  }
  const peer = AccountIdSchema.safeParse(
    members.find((member) => member.accountId !== viewerAccountId)?.accountId
  )
  return peer.success
    ? () => openContactChat({ accountId: viewerAccountId, personId: peer.data })
    : null
}

export function SpaceConversationTab({
  space,
  members,
  viewerAccountId
}: {
  space: SpaceSummary
  members: readonly SpaceMember[]
  viewerAccountId: AccountId | null
}): React.JSX.Element {
  const t = useTranslate()
  const open = useOpenSpaceConversation(space, viewerAccountId, members)
  const parsedConversation = ConversationIdSchema.safeParse(space.conversationId)
  const conversationId = parsedConversation.success ? parsedConversation.data : null
  return (
    <section className="flex flex-col gap-2">
      <SpaceSectionTitle
        action={
          open ? (
            <Button type="button" variant="ghost" size="toolbar" onClick={open}>
              <MessageSquare aria-hidden />
              {t('sharedSpaces.openConversation', 'Open conversation')}
            </Button>
          ) : null
        }
      >
        {t('sharedSpaces.conversation', 'Conversation')}
      </SpaceSectionTitle>
      {space.kind === 'group' && viewerAccountId && conversationId ? (
        <RecentGroupMessages
          accountId={viewerAccountId}
          conversationId={conversationId}
          members={members}
        />
      ) : (
        <SpaceEmptyLine>
          {t('sharedSpaces.directConversation', 'Messages stay in your chat with this person.')}
        </SpaceEmptyLine>
      )}
    </section>
  )
}

function RecentGroupMessages({
  accountId,
  conversationId,
  members
}: {
  accountId: AccountId
  conversationId: ConversationId
  members: readonly SpaceMember[]
}): React.JSX.Element {
  const t = useTranslate()
  const chat = useUnifiedGroupChat(accountId, conversationId)
  const recent = chat.messages
    .filter((message) => !message.deletedAt && message.body.trim() !== '')
    .slice(-RECENT_MESSAGE_COUNT)
  if (chat.loadingInitial && recent.length === 0) {
    return <SpaceEmptyLine>{t('sharedSpaces.loadingMessages', 'Loading messages…')}</SpaceEmptyLine>
  }
  if (recent.length === 0) {
    return <SpaceEmptyLine>{t('sharedSpaces.noMessages', 'No messages yet.')}</SpaceEmptyLine>
  }
  return (
    <ol className="flex flex-col">
      {recent.map((message) => {
        const name = senderName(message, chat.group, members)
        return (
          <li key={message.clientId}>
            <SpaceRow
              leading={
                message.senderBotId ? (
                  <CarriedBotAvatar name={name} className="size-8" />
                ) : (
                  <PersonAvatar
                    className="size-8"
                    name={name}
                    face={{ kind: 'generated', seed: message.senderId }}
                  />
                )
              }
              title={name}
              detail={formatPlainTextPreview(message.body)}
              trailing={
                <time
                  dateTime={message.createdAt}
                  className="text-settings-caption text-muted-foreground tabular-nums"
                >
                  {activityTime(message.createdAt)}
                </time>
              }
            />
          </li>
        )
      })}
    </ol>
  )
}

function runStateLabel(state: ActiveAgentRunView['state'], t: ReturnType<typeof useTranslate>) {
  switch (state) {
    case 'queued':
      return t('sharedSpaces.run.queued', 'Queued')
    case 'claimed':
    case 'working':
      return t('sharedSpaces.run.working', 'In progress')
    case 'offline':
      return t('sharedSpaces.run.offline', 'Host offline')
  }
}

function endedLabel(outcome: EndedAgentRunView['outcome'], t: ReturnType<typeof useTranslate>) {
  switch (outcome) {
    case 'completed':
      return t('sharedSpaces.run.completed', 'Done')
    case 'quiet':
      return t('sharedSpaces.run.quiet', 'Finished without a reply')
    case 'failed':
      return t('sharedSpaces.run.failed', 'Failed')
    case 'canceled':
      return t('sharedSpaces.run.canceled', 'Canceled')
  }
}

/** Bot work requested in the space's conversation, live from the chat store. */
export function SpaceTaskRows({
  space,
  bots,
  emptyText
}: {
  space: SpaceSummary
  bots: readonly GroupConversationView['botMembers'][number][]
  emptyText: string
}): React.JSX.Element {
  const t = useTranslate()
  const parsed = ConversationIdSchema.safeParse(space.conversationId)
  const conversationId = parsed.success ? parsed.data : null
  const active = useChatAgentRuns(conversationId)
  const ended = useChatEndedAgentRuns(conversationId)
  const botName = (botId: string): string =>
    bots.find((bot) => bot.botId === botId)?.displayName ?? t('sharedSpaces.bot', 'Bot')
  if (active.length === 0 && ended.length === 0) {
    return <SpaceEmptyLine>{emptyText}</SpaceEmptyLine>
  }
  return (
    <div className="flex flex-col">
      {active.map((run) => (
        <SpaceRow
          key={run.runId}
          leading={
            <SpaceIconTile>
              <CircleDot />
            </SpaceIconTile>
          }
          title={run.stepLabel ?? t('sharedSpaces.run.requested', 'Requested work')}
          detail={`${botName(run.botId)} · ${runStateLabel(run.state, t)}`}
        />
      ))}
      {ended.map((run) => (
        <SpaceRow
          key={run.runId}
          leading={
            <SpaceIconTile>
              <CircleCheck />
            </SpaceIconTile>
          }
          title={t('sharedSpaces.run.finished', 'Run by {{bot}}', { bot: botName(run.botId) })}
          detail={endedLabel(run.outcome, t)}
        />
      ))}
    </div>
  )
}
