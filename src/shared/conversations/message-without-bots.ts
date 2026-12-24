import { hasMessageAttachments } from './chat-attachments'
import type { BotId, MessageMentionView, MessageView } from './chat-view'
import { findBoundaryMentionIndex } from './mention-boundary'

export type MessageWithoutBots = {
  body: string
  mentions: MessageMentionView[]
  metadata: Record<string, unknown>
}

function mentionLabel(mention: MessageMentionView): string {
  return (mention.label ?? '').trim().replace(/^[@\uff20]/, '')
}

function removeLabel(body: string, label: string, keptLabels: readonly string[]): string {
  const lower = label.toLowerCase()
  const longerKept = keptLabels.filter((kept) => kept.length > lower.length)
  let text = body
  let from = 0
  while (from < text.length) {
    const lowerText = text.toLowerCase()
    const at = findBoundaryMentionIndex(lowerText, lower, from)
    if (at === -1) {
      return text
    }
    if (longerKept.some((kept) => lowerText.startsWith(kept, at + 1))) {
      from = at + 1
      continue
    }
    const before = text.slice(0, at)
    const after = text.slice(at + 1 + label.length)
    text = before + (before === '' || /\s$/.test(before) ? after.replace(/^[ \t]+/, '') : after)
    from = at
  }
  return text
}

/**
 * The same message with some bots no longer mentioned, or null when it mentions none of them or
 * nothing would be left to send.
 */
export function messageWithoutBots(
  message: Pick<MessageView, 'body' | 'mentions' | 'metadata'>,
  botIds: readonly BotId[]
): MessageWithoutBots | null {
  const isRemoved = (mention: MessageMentionView) =>
    mention.kind === 'bot' && botIds.includes(mention.botId)
  const all = message.mentions ?? []
  const removed = all.filter(isRemoved)
  if (removed.length === 0) {
    return null
  }
  const mentions = all.filter((mention) => !isRemoved(mention))
  const keptLabels = mentions.map((mention) => mentionLabel(mention).toLowerCase())
  let body = message.body
  for (const mention of removed) {
    const label = mentionLabel(mention)
    // Two members can share a name. The text then still names the one that stays.
    if (label && !keptLabels.includes(label.toLowerCase())) {
      body = removeLabel(body, label, keptLabels)
    }
  }
  body = body.trim()
  const metadata = { ...message.metadata }
  const permissions = metadata.auto_invite_permissions
  if (permissions && typeof permissions === 'object') {
    metadata.auto_invite_permissions = Object.fromEntries(
      Object.entries(permissions).filter(([id]) => !botIds.some((botId) => botId === id))
    )
  }
  return body || hasMessageAttachments(metadata) ? { body, mentions, metadata } : null
}
