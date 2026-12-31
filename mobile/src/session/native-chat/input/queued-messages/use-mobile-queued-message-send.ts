import { useCallback } from 'react'
import type { AgentSessionSendResult } from '../../../../../../src/shared/agent-session/agent-session-wire'
import { queuedMessageSendAvailability } from '../../../../../../src/shared/agent-session/view/queued-message-send-availability'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import type { MobileStructuredAgentMutate } from '../../agent-session/use-mobile-structured-agent-mutation'
import type { MobileQueuedMessageCard } from './mobile-structured-queued-message-cards'

/** Sends one queued card, and says so when the host kept it waiting instead. */
export function useMobileQueuedMessageSend({
  cards,
  mutate,
  onNotice,
  resolved
}: {
  cards: readonly MobileQueuedMessageCard[]
  mutate: MobileStructuredAgentMutate
  onNotice: ((message: string) => void) | undefined
  resolved: (accepted: boolean) => boolean
}): (messageId: string) => Promise<boolean> {
  const t = useMobileTranslation()
  return useCallback(
    async (messageId) => {
      const pressed = cards.find((card) => card.messageId === messageId)
      const result = await mutate<AgentSessionSendResult>(
        'agentSession.queuedMessageSend',
        'agentSession.queuedMessageSend',
        { messageId }
      )
      // A queued receipt acknowledges the tap, not delivery into the running turn.
      if (
        result.status === 'accepted' &&
        'queued' in result.value &&
        result.value.queued.state === 'waiting'
      ) {
        onNotice?.(
          pressed && queuedMessageSendAvailability(pressed) === 'when-ready'
            ? t(
                'session.queuedMessageCardRow.sendingWhenReady',
                'Not sent yet. It sends as soon as the agent can take it.'
              )
            : t(
                'session.queuedMessageCardRow.stillQueued',
                'The chat changed. Your message is still queued.'
              )
        )
      }
      return resolved(result.status === 'accepted')
    },
    [cards, mutate, onNotice, resolved, t]
  )
}
