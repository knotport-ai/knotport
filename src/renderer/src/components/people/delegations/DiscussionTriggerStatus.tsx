// Under the viewer's own message that mentions two bots: that their discussion waits for one to come
// online, or why it did not start, and Retry while trying again can help. Never a silent nothing.
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { BotId, MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import {
  discussionTriggerOf,
  type DiscussionTriggerView
} from '../../../../../shared/conversations/discussion-trigger'
import { useComposerBotMention } from '../../conversations/composer-bot-mention'
import { chatErrorSentence, getChatClientStore } from '../chat-client-store'
import { contactDisplayName } from '../people-view-model'
import { useChatStoreSelection } from '../use-chat-store-selection'
import { usePeople } from '../use-people'
import { discussionTriggerText } from './discussion-trigger-words'

export function DiscussionTriggerStatus({
  message
}: {
  message: MessageView
}): React.JSX.Element | null {
  const trigger = message.serverId ? discussionTriggerOf(message.metadata) : null
  return trigger && (trigger.status === 'held' || trigger.status === 'not_started') ? (
    <PendingTrigger message={message} trigger={trigger} />
  ) : null
}

/** Whether a discussion that this message asked for has since got going. */
export function discussionTriggerSettled(
  { serverId }: Pick<MessageView, 'serverId'>,
  { discussionId }: Pick<DiscussionTriggerView, 'discussionId'>,
  delegations: readonly DelegationView[],
  messages: readonly MessageView[]
): boolean {
  return delegations.some(({ id, originMessageId, discussion }) => {
    if (!discussion) {
      return false
    }
    // A held one is this message's own; a retried one was opened by a message that answers it.
    if (id === discussionId) {
      return discussion.pauseReason !== 'bot_offline'
    }
    return messages.some(
      (origin) => origin.serverId === originMessageId && origin.replyToMessageId === serverId
    )
  })
}

function PendingTrigger({
  message,
  trigger: stored
}: {
  message: MessageView
  trigger: DiscussionTriggerView
}): React.JSX.Element | null {
  const t = useTranslate()
  const { conversationId, serverId } = message
  // The server keeps the first status in the message, so what a retry said is held here.
  const [retried, setRetried] = useState<DiscussionTriggerView | null>(null)
  const [busy, setBusy] = useState(false)
  const trigger = retried ?? stored
  const mentionBot = useComposerBotMention(conversationId)
  const { snapshot: people } = usePeople()
  const { settled, group, accountId } = useChatStoreSelection((snapshot, store) => ({
    settled: discussionTriggerSettled(
      message,
      trigger,
      store.getCachedDelegations(conversationId) ?? [],
      [
        ...(store.getCachedGroupHistory(conversationId)?.messages ??
          store.getCachedHistory(conversationId)?.messages ??
          []),
        ...store.getRecentMessages(conversationId)
      ]
    ),
    group:
      snapshot.status === 'ready' ? snapshot.groups?.find(({ id }) => id === conversationId) : null,
    accountId: snapshot.status === 'ready' ? snapshot.accountId : null
  }))
  if (settled || trigger.status === 'opened' || trigger.status === 'steered') {
    return null
  }

  const mentioned = (message.mentions ?? []).flatMap((mention) =>
    mention.kind === 'bot' ? [mention] : []
  )
  const ownerOf = (botId: string): string | undefined =>
    group?.botMembers.find((member) => member.botId === botId)?.ownerAccountId
  const own =
    mentioned.find(({ botId }) => botId === trigger.initiatorBotId) ??
    mentioned.find(({ botId }) => ownerOf(botId) === accountId)
  const peer =
    mentioned.find(({ botId }) => botId === trigger.peerBotId) ??
    mentioned.find((mention) => mention !== own)
  const peerAccountId = trigger.peerAccountId ?? (peer ? ownerOf(peer.botId) : undefined)
  const contact =
    people.kind === 'ready' ? people.contacts.find(({ id }) => id === peerAccountId) : undefined
  const botTag = t('bots.groups.botTag', 'Bot')
  const text = discussionTriggerText(
    trigger.reason,
    {
      bot: own?.label?.trim() || botTag,
      peerBot: peer?.label?.trim() || botTag,
      peerOwner:
        (contact ? contactDisplayName(contact) : undefined) ||
        group?.members.find((member) => member.accountId === peerAccountId)?.displayName ||
        t('people.discussion.unknownPerson', 'Someone')
    },
    t
  )

  const retry = async (): Promise<void> => {
    const { api } = getChatClientStore()
    if (!api || !serverId || busy) {
      return
    }
    setBusy(true)
    const botIds: BotId[] = own ? [own.botId] : []
    try {
      const result = await api.retryDiscussion({
        conversationId,
        messageId: serverId,
        body: message.body,
        botIds
      })
      if (result.ok) {
        setRetried(
          result.value.trigger ?? {
            ...trigger,
            status: 'opened',
            discussionId: result.value.delegation.id
          }
        )
      } else if (result.error.kind === 'refused' && result.error.discussionReason) {
        setRetried({ ...trigger, status: 'not_started', reason: result.error.discussionReason })
      } else {
        toast(chatErrorSentence(result.error))
      }
    } catch {
      toast(
        t('people.discussion.trigger.retryFailed', "Couldn't try again. Check your connection.")
      )
    } finally {
      setBusy(false)
    }
  }

  const canAsk = trigger.status === 'not_started' && peer && mentionBot
  return (
    <div
      role="status"
      data-discussion-trigger={trigger.status}
      data-discussion-trigger-reason={trigger.reason ?? undefined}
      className="mt-1 flex max-w-[88%] flex-wrap items-center justify-end gap-x-1.5 px-1 text-xs leading-[18px] text-chat-foreground-faint"
    >
      <span className="min-w-0 text-end wrap-break-word">{text}</span>
      {trigger.retryable ? (
        <Button
          type="button"
          variant="secondary-pill"
          size="composer-pill"
          data-discussion-retry=""
          busy={busy}
          busyShows="spinner"
          busyLabel={t('people.discussion.trigger.retrying', 'Retrying…')}
          onClick={() => void retry()}
        >
          {t('people.chat.retry', 'Retry')}
        </Button>
      ) : null}
      {canAsk && trigger.reason !== 'PEER_BOT_UNAVAILABLE' ? (
        <Button
          type="button"
          variant="link-muted"
          size="inlineInherit"
          data-discussion-ask-instead=""
          onClick={() => mentionBot({ botId: peer.botId, name: peer.label?.trim() || botTag })}
        >
          {t('people.discussion.trigger.askInstead', 'Ask one question instead')}
        </Button>
      ) : null}
    </div>
  )
}
