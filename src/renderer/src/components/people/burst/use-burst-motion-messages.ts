// Tells the transcript's own entrance which messages a burst moves by itself.
import { useMemo, useState } from 'react'
import { collectTranscriptBursts } from '@/lib/list-interaction/chat-transcript-window'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { TranscriptMotionMessage } from '../message-motion/use-transcript-message-motion'

/** A message on its own, and the first of a burst, arrive like any other. Once another joins one
 *  already on screen, all of that burst is its own to move. Several that arrive together have no
 *  bubble to leave yet, so they too arrive like any other. */
export function burstMotionMessages(
  messages: readonly MessageView[],
  {
    accountId,
    isSystemMessage,
    onScreen
  }: {
    accountId: string
    isSystemMessage: (message: MessageView) => boolean
    onScreen: ReadonlySet<string>
  }
): TranscriptMotionMessage[] {
  const moved = new Set<string>()
  for (const [firstId, parts] of collectTranscriptBursts(messages, isSystemMessage)) {
    if (parts.length > 1 && onScreen.has(firstId)) {
      parts.forEach((part) => moved.add(part.clientId))
    }
  }
  return messages.map((message) => ({
    id: message.clientId,
    createdAt: message.createdAt,
    body: message.body,
    isOwn: message.senderKind !== 'bot' && message.senderId === accountId,
    selfAnimated: moved.has(message.clientId)
  }))
}

const idsOf = (messages: readonly MessageView[]): ReadonlySet<string> =>
  new Set(messages.map((message) => message.clientId))

export function useBurstMotionMessages(
  messages: readonly MessageView[],
  accountId: string,
  isSystemMessage: (message: MessageView) => boolean
): readonly TranscriptMotionMessage[] {
  const lastId = messages.at(-1)?.clientId ?? null
  // What was on screen before the newest message came. A receipt alone changes nothing here.
  const [seen, setSeen] = useState(() => ({ lastId, messages, onScreen: idsOf(messages) }))
  if (seen.lastId !== lastId) {
    setSeen({ lastId, messages, onScreen: idsOf(seen.messages) })
  }
  const { onScreen } = seen
  return useMemo(
    () => burstMotionMessages(messages, { accountId, isSystemMessage, onScreen }),
    [accountId, isSystemMessage, messages, onScreen]
  )
}
