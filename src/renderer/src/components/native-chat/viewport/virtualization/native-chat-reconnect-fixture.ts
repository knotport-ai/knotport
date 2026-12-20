import type {
  AgentSessionHistoryPage,
  AgentSessionSubscribeEvent
} from '../../../../../../shared/agent-session/agent-session-wire'
import {
  reconnectAttempt,
  waitingCard
} from '../../../../../../shared/agent-session/view/live-read/queued-reconnect.test-fixture'
import { findStructuredAgentSessionReadOwner } from '../../session/structured/read/structured-agent-session-read-owner-registry'

export function fixtureReconnectStorm(page: AgentSessionHistoryPage) {
  const { sessionId, epoch, items } = page
  const turn = items.at(-3)!
  let sequence = items.length
  let opens = 0
  let revisions = 0
  const reply = items.at(-1)!
  return (emit: (event: AgentSessionSubscribeEvent) => void) => {
    opens++
    const state = () =>
      findStructuredAgentSessionReadOwner(sessionId, { kind: 'local' })?.getSnapshot().state
    const report = () => {
      const current = state()
      document.documentElement.dataset.fixtureRead = JSON.stringify({
        count: current?.items.length,
        submissions: current?.submissions.length,
        status: current?.status,
        sequence: current?.cursor?.sequence,
        resumed: opens > 1
      })
    }
    const attempt = (n: number, rejected: boolean) =>
      reconnectAttempt(
        sessionId,
        epoch,
        turn.itemId,
        n,
        turn.observedAt + (n - items.length) * 50,
        rejected
      )
    const send = () => {
      emit(attempt(++sequence, false))
      report()
    }
    const reject = () => {
      const event = attempt(sequence++, true)
      revisions++
      // Keep the text on one line so a scroll shift cannot be caused by wrapping.
      event.batch.items.push({
        ...reply,
        revision: reply.revision + revisions,
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [
            {
              type: 'text',
              text: `I am checking the changes. ${'Reviewing build 240.'.slice(0, revisions)}`
            }
          ]
        }
      })
      emit(event)
      report()
    }
    const burst = () => {
      const events = Array.from({ length: 75 }, () => {
        sequence += 2
        return attempt(sequence - 1, true)
      })
      const last = events.at(-1)!
      emit({
        ...last,
        batch: {
          ...last.batch,
          items: events.flatMap((e) => e.batch.items),
          submissions: events.flatMap((e) => e.batch.submissions)
        }
      })
      report()
    }
    const end = () => emit({ type: 'end' })
    const actions = {
      'fixture-submit': send,
      'fixture-reject': reject,
      'fixture-catch-up': burst,
      'fixture-end': end
    }
    for (const [name, handler] of Object.entries(actions)) {
      window.addEventListener(name, handler)
    }
    if (opens > 1) {
      emit({
        type: 'batch',
        sessionId,
        working: true,
        queuedMessages: [waitingCard],
        batch: { cursor: { epoch, sequence }, items: [], submissions: [], removedItemIds: [] }
      })
      report()
    } else {
      emit({ type: 'snapshot', sessionId, page, fence: 1, hostNow: page.hostNow })
      report()
    }
    return () => {
      for (const [name, handler] of Object.entries(actions)) {
        window.removeEventListener(name, handler)
      }
    }
  }
}
