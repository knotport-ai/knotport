import type {
  AgentSessionHistoryPage,
  AgentSessionSubscribeEvent
} from '../../../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'

const WORK_ROWS = 40
const WORK_NOTE = Array.from(
  { length: 6 },
  () => 'I compared the installation steps with the latest build and noted each difference.'
).join(' ')

/** Two short turns, then a running one whose work is many viewports tall. */
export function appendSettlingHistory(items: AgentJournalRenderItem[], now: number) {
  items.length = 0
  function append(body: AgentJournalRenderItem['body'], turnItemId?: string) {
    const sequence = items.length + 1
    const itemId = `item-${sequence}`
    items.push({
      itemId,
      sequence,
      revision: 1,
      observedAt: now - 60_000 + sequence * 100,
      ...(turnItemId ? { turnScope: { kind: 'turn' as const, turnItemId } } : {}),
      body
    })
    return itemId
  }
  function message(role: 'user' | 'assistant', text: string, turnItemId: string) {
    append({ kind: 'message', role, blocks: [{ type: 'text', text }] }, turnItemId)
  }
  for (let i = 0; i < 3; i++) {
    const running = i === 2
    const startedAt = now - 60_000 + i * 1000
    const turn = append({
      kind: 'turn',
      turnId: String(i),
      startedAt,
      ...(running
        ? { state: 'running' as const }
        : {
            state: 'completed' as const,
            outcome: 'success' as const,
            completedAt: startedAt + 900,
            durationMs: 900
          })
    })
    message('user', `Check the release notes for build ${i}.`, turn)
    if (!running) {
      message('assistant', `Build ${i} passed the release checks.`, turn)
      continue
    }
    for (let row = 0; row < WORK_ROWS; row++) {
      message('assistant', `Step ${row + 1}. ${WORK_NOTE}`, turn)
      append(
        {
          kind: 'tool-call',
          name: 'read_file',
          input: { path: `notes-${row}.md` },
          state: 'completed'
        },
        turn
      )
    }
  }
}

/** `fixture-settle-turn` completes the running turn; its detail can also empty the queue, which
 * shortens the dock in the same commit. */
export function fixtureSettle(page: AgentSessionHistoryPage) {
  const { sessionId, epoch, items } = page
  const turn = items.findLast((item) => item.body.kind === 'turn')!
  return (emit: (event: AgentSessionSubscribeEvent) => void) => {
    const settle = (event: Event) => {
      const now = Date.now()
      const sequence = items.length + 1
      emit({
        type: 'batch',
        sessionId,
        working: false,
        ...(event instanceof CustomEvent && event.detail?.clearQueue ? { queuedMessages: [] } : {}),
        batch: {
          cursor: { epoch, sequence },
          removedItemIds: [],
          submissions: [],
          items: [
            {
              ...turn,
              revision: 2,
              body: {
                kind: 'turn',
                turnId: '2',
                startedAt: now - 58_000,
                state: 'completed',
                outcome: 'success',
                completedAt: now,
                durationMs: 58_000
              }
            },
            {
              itemId: `item-${sequence}`,
              sequence,
              revision: 1,
              observedAt: now,
              turnScope: { kind: 'turn', turnItemId: turn.itemId },
              body: {
                kind: 'message',
                role: 'assistant',
                blocks: [{ type: 'text', text: 'Build 2 is ready for release.' }]
              }
            }
          ]
        }
      })
    }
    window.addEventListener('fixture-settle-turn', settle)
    emit({ type: 'snapshot', sessionId, page, fence: 1, hostNow: page.hostNow })
    return () => window.removeEventListener('fixture-settle-turn', settle)
  }
}
