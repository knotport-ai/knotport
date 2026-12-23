import { useMemo, type RefObject } from 'react'
import type { PrivateChatMessage } from './private-mode-types'
import { useTranscriptExitMotion } from '../../conversations/delete-motion/use-transcript-exit-motion'
import { useTranscriptMessageMotion } from '../message-motion/use-transcript-message-motion'

const messageId = (message: PrivateChatMessage): string => message.messageId

function isBotMessage(message: PrivateChatMessage): boolean {
  return message.senderKind === 'bot' || Boolean(message.botMeta)
}

export function samePrivateAuthor(a: PrivateChatMessage, b: PrivateChatMessage): boolean {
  return isBotMessage(a)
    ? isBotMessage(b) && a.botMeta?.botId === b.botMeta?.botId
    : !isBotMessage(b) && a.direction === b.direction
}

/** Animates messages in and out. Render the returned element inside the transcript. */
export function usePrivateMessageMotion({
  messages,
  ...transcript
}: {
  messages: readonly PrivateChatMessage[]
  scrollRef: RefObject<HTMLDivElement | null>
  followingRef: RefObject<boolean>
  threadKey: string
}): React.JSX.Element {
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
  return useTranscriptExitMotion({
    scrollRef: transcript.scrollRef,
    transcriptKey: transcript.threadKey,
    messages,
    messageId
  })
}
