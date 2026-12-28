import type { FileLinkActions } from '@/components/terminal-pane/links/files/terminal-file-link-actions'
import type { NativeChatComposerHandle } from '../../composer/native-chat-composer-types'
import type { NativeChatFileLinkContext } from '../../links/actions/native-chat-file-link-context'
import { nativeChatLinkActions } from '../../links/actions/native-chat-link-target-actions'
import { readNativeChatQuotableSelection } from '../../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { readRichChatQuote } from '../../../../../../shared/native-chat/copy/rich-copy-selection'
import type { RichCopyContent } from '../../../../../../shared/native-chat/copy/rich-copy-document'
import type { NativeChatMessageListHandle } from '../../messages/actions/use-native-chat-reveal-latest'
import type { NativeChatReplySource } from '../../composer/reply/native-chat-reply-context'

export type NativeChatContextMenuTarget = {
  /** The selection the "Add to chat" offer would quote. */
  quoteText: string | null
  link: FileLinkActions | null
  codeText: string | null
  /** The quoted passage of a reply that was right-clicked, as Copy quote puts it on the clipboard. */
  passage: RichCopyContent | null
  messageId: string | null
  messageText: string | null
  messageAuthor: string | null
  messageSenderName: string | null
  messageSenderKind?: 'bot' | 'person' | null
  messageSenderId?: string | null
  messageSenderAvatarSeed?: string | null
  messageSenderAvatarUrl?: string | null
  rewindItemId: string | null
  /** A message of the owner's posted to the chat's Slack thread, which Delete from Slack takes back. */
  slackPostedItemId: string | null
  /** The message a Reply would answer, and where in the chat it was right-clicked. */
  replyTo: { source: NativeChatReplySource; from: Element } | null
}

export const noNativeChatContextMenuTarget: NativeChatContextMenuTarget = {
  quoteText: null,
  link: null,
  codeText: null,
  passage: null,
  messageId: null,
  messageText: null,
  messageAuthor: null,
  messageSenderName: null,
  messageSenderKind: null,
  messageSenderId: null,
  messageSenderAvatarSeed: null,
  messageSenderAvatarUrl: null,
  rewindItemId: null,
  slackPostedItemId: null,
  replyTo: null
}

export type NativeChatLinkContextResolver = (
  href: string,
  link: Element
) => NativeChatFileLinkContext | null

export type NativeChatContextMenuTargetSources = {
  root: HTMLElement | null
  composer: Pick<NativeChatComposerHandle, 'acceptsText'> | null
  messageList: Partial<Pick<NativeChatMessageListHandle, 'messageCopyText'>> | null
  linkContext: NativeChatFileLinkContext | null | NativeChatLinkContextResolver
}

/** The outermost quote around `element` in an agent's reply. A callout is drawn as a note, not a quote. */
function readQuotedPassage(element: Element | null): RichCopyContent | null {
  const reply = element?.closest('[data-native-chat-quote-source]')
  let quote = element?.closest('blockquote') ?? null
  if (!reply || !quote || !reply.contains(quote)) {
    return null
  }
  for (
    let around = quote.parentElement?.closest('blockquote');
    around && reply.contains(around);
    around = around.parentElement?.closest('blockquote')
  ) {
    quote = around
  }
  return readRichChatQuote(quote)
}

/** Rows mark themselves with ids only; their text comes from the transcript the rows draw. */
export function readNativeChatContextMenuTarget(
  target: EventTarget | null,
  { root, composer, messageList, linkContext }: NativeChatContextMenuTargetSources
): NativeChatContextMenuTarget {
  const element = target instanceof Element ? target : null
  const quotable = root && composer?.acceptsText() ? readNativeChatQuotableSelection(root) : null
  // The attribute, not the resolved `href` property, which rewrites chat file links into page URLs.
  const link = element?.closest('a[href], [data-native-chat-link-href]')
  const href = link?.getAttribute('data-native-chat-link-href') ?? link?.getAttribute('href')
  const messageRow = element?.closest('[data-native-chat-message-id]')
  const messageId = messageRow?.getAttribute('data-native-chat-message-id')
  const author =
    element
      ?.closest('[data-native-chat-message-author]')
      ?.getAttribute('data-native-chat-message-author') ?? null
  const senderName =
    element
      ?.closest('[data-native-chat-sender-name]')
      ?.getAttribute('data-native-chat-sender-name') ?? null
  const rawSenderKind =
    element
      ?.closest('[data-native-chat-sender-kind]')
      ?.getAttribute('data-native-chat-sender-kind') ?? null
  const senderKind = rawSenderKind === 'bot' || rawSenderKind === 'person' ? rawSenderKind : null
  const senderId =
    element?.closest('[data-native-chat-sender-id]')?.getAttribute('data-native-chat-sender-id') ??
    null
  const senderAvatarSeed =
    element
      ?.closest('[data-native-chat-sender-avatar-seed]')
      ?.getAttribute('data-native-chat-sender-avatar-seed') ?? null
  const senderAvatarUrl =
    element
      ?.closest('[data-native-chat-sender-avatar-url]')
      ?.getAttribute('data-native-chat-sender-avatar-url') ?? null
  const messageText = (messageId && messageList?.messageCopyText?.(messageId)) || null
  return {
    quoteText: quotable?.text ?? null,
    link:
      href && link
        ? nativeChatLinkActions(
            href,
            typeof linkContext === 'function' ? linkContext(href, link) : linkContext
          )
        : null,
    codeText:
      element
        ?.closest('[data-native-chat-code-block]')
        ?.querySelector('[data-native-chat-code-content]')?.textContent || null,
    passage: readQuotedPassage(element),
    messageId: messageId ?? null,
    messageText,
    messageAuthor: author,
    messageSenderName: senderName,
    messageSenderKind: senderKind,
    messageSenderId: senderId,
    messageSenderAvatarSeed: senderAvatarSeed,
    messageSenderAvatarUrl: senderAvatarUrl,
    rewindItemId:
      element
        ?.closest('[data-native-chat-rewind-item]')
        ?.getAttribute('data-native-chat-rewind-item') ?? null,
    slackPostedItemId:
      element
        ?.closest('[data-native-chat-slack-posted]')
        ?.getAttribute('data-native-chat-slack-posted') ?? null,
    replyTo:
      element &&
      messageId &&
      messageText &&
      (author === 'agent' || author === 'user') &&
      // A subagent's own messages are not this chat's to reply to.
      !element.closest('[data-native-chat-subagent-view]') &&
      // A sending or not-sent row's id goes away once it settles; its own Reply is hidden too.
      !messageRow?.hasAttribute('data-native-chat-reply-unavailable')
        ? { source: { messageId, author, text: messageText }, from: element }
        : null
  }
}
