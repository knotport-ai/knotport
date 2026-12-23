import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import { captionlessAttachmentText } from '../attachment-preview-text'
import { withReplyQuotes } from './message-quote-model'

/** Gives messages that only name a reply target, as mobile sends them, the quote Desktop renders. */
export function useReplyQuotes({
  shown,
  messages,
  accountId,
  authorNameOf
}: {
  shown: readonly MessageView[]
  /** Every loaded message of the conversation, where the reply targets are looked up. */
  messages: readonly MessageView[]
  accountId: AccountId
  authorNameOf: (message: MessageView) => string
}): readonly MessageView[] {
  const t = useTranslate()
  // A quote of your own message carries your name, not "You", as Desktop quotes do.
  const ownName = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.displayName?.trim())
  return useMemo(
    () =>
      withReplyQuotes(shown, messages, (target) => {
        const isBot = target.senderKind === 'bot'
        return {
          messageId: target.clientId,
          authorName: (!isBot && target.senderId === accountId && ownName) || authorNameOf(target),
          snippet: captionlessAttachmentText(target, t) || target.body,
          senderKind: isBot ? 'bot' : 'person'
        }
      }),
    [accountId, authorNameOf, messages, ownName, shown, t]
  )
}
