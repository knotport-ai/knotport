import { useMemo, type RefObject } from 'react'
import type { PrivateChatMessage } from './private-mode-types'
import { useTranscriptMessageMotion } from '../message-motion/use-transcript-message-motion'

function isBotMessage(message: PrivateChatMessage): boolean {
  return message.senderKind === 'bot' || Boolean(message.botMeta)
}

export function samePrivateAuthor(a: PrivateChatMessage, b: PrivateChatMessage): boolean {
  return isBotMessage(a)
    ? isBotMessage(b) && a.botMeta?.botId === b.botMeta?.botId
    : !isBotMessage(b) && a.direction === b.direction
}

export function usePrivateMessageMotion({
  messages,
  ...transcript
}: {
  messages: readonly PrivateChatMessage[]
  scrollRef: RefObject<HTMLDivElement | null>
  followingRef: RefObject<boolean>
  threadKey: string
}): void {
  const motionMessages = useMemo(
    () =>
      messages.map((message) => ({
        id: message.messageId,
        createdAt: message.createdAt,
        body: message.body,
        isOwn: !isBotMessage(message) && message.direction === 'outgoing'
      })),
    [messages]
  )
  useTranscriptMessageMotion({ ...transcript, messages: motionMessages })
}
