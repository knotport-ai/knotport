// `/summarize`: asks your own Bot for a recap that only you see. Nothing reaches the chat until you
// post it yourself.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  recentSummaryMessages,
  type ConversationSummaryFailure,
  type ConversationSummaryMessage
} from '../../../../../shared/conversations/conversation-summary'
import type { AccountId } from '../../../../../shared/conversations/people'

export type ConversationSummaryState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; text: string; botName: string | null }
  | { phase: 'failed'; reason: ConversationSummaryFailure | 'empty' }

const IDLE: ConversationSummaryState = { phase: 'idle' }

export function useConversationSummary(accountId: AccountId, conversationId: string | null) {
  // Kept with the chat it belongs to, so another chat opens with no card instead of this one's.
  const [held, setHeld] = useState<{ chat: string | null; state: ConversationSummaryState }>({
    chat: conversationId,
    state: IDLE
  })
  const state = held.chat === conversationId ? held.state : IDLE
  const setState = useCallback(
    (next: ConversationSummaryState) => setHeld({ chat: conversationId, state: next }),
    [conversationId]
  )
  // Only the latest request may fill the card; leaving the chat, closing the card or asking again
  // drops the earlier answer.
  const turn = useRef(0)
  useEffect(() => {
    turn.current += 1
  }, [conversationId])

  const start = useCallback(
    async (messages: readonly ConversationSummaryMessage[]) => {
      const summarize = window.api?.chat?.summarizeConversation
      const current = ++turn.current
      const picked = recentSummaryMessages(messages)
      if (!conversationId || !summarize) {
        setState({ phase: 'failed', reason: 'failed' })
        return
      }
      if (picked.length === 0) {
        setState({ phase: 'failed', reason: 'empty' })
        return
      }
      setState({ phase: 'loading' })
      const result = await summarize({
        expectedAccountId: accountId,
        conversationId,
        botId: null,
        messages: picked
      }).catch(() => ({ ok: false as const, error: 'failed' as const }))
      if (turn.current !== current) {
        return
      }
      setState(
        result.ok
          ? { phase: 'ready', text: result.text, botName: result.botName }
          : { phase: 'failed', reason: result.error }
      )
    },
    [accountId, conversationId, setState]
  )

  const close = useCallback(() => {
    turn.current += 1
    setState(IDLE)
  }, [setState])

  return { state, start, close }
}

export type ConversationSummary = ReturnType<typeof useConversationSummary>
