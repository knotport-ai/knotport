// @vitest-environment happy-dom
import { createRef } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import type { BotGroupTurn as Turn } from '../../../../shared/bots/bot-group'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { BotGroupTurn } from './BotGroupTurn'
import { BotGroupTranscriptRows } from './bot-group-transcript-rows'

beforeEach(() => {
  vi.spyOn(catalog, 'useBots').mockReturnValue([])
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const moved = (id: string): AgentJournalItemBody => ({
  kind: 'bot-item-note',
  noteId: id,
  by: 'bot',
  entries: [
    {
      uid: id,
      number: 7,
      title: `Bed ${id}`,
      status: 'done',
      event: 'status',
      from: 'working',
      to: 'done'
    }
  ]
})
const words = (text: string): AgentJournalItemBody => ({
  kind: 'message',
  role: 'assistant',
  blocks: [{ type: 'text', text }]
})

/** A member's finished turn: a step, a subagent, a change, a subagent, its reply; no roster names either. */
function memberTurn(operationId: string): Turn {
  const own = (id: string) => `${id}-${operationId}`
  const rows: [string, AgentJournalItemBody, agentId?: string][] = [
    [
      own('turn'),
      {
        kind: 'turn',
        turnId: own('provider'),
        state: 'completed',
        // What its journal calls the turn, which is not what the room calls it.
        userItemId: own('mail'),
        startedAt: 1_000,
        completedAt: 9_000,
        outcome: 'success'
      }
    ],
    [own('mail'), { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Sort.' }] }],
    [own('look'), { kind: 'tool-call', name: 'Bash', input: {}, state: 'completed' }],
    [own('counted'), words('Counted the seeds.'), own('counter')],
    [own('moved'), moved(own('moved'))],
    [own('labelled'), words('Labelled the beds.'), own('labeller')],
    [own('reply'), words(`Beds sorted for ${operationId}.`)]
  ]
  return {
    operationId,
    botId: `bot-${operationId}`,
    botName: `Helper ${operationId}`,
    avatar: null,
    agent: 'claude',
    sessionId: `session-${operationId}`,
    frozenItems: rows.map(([itemId, body, agentId], sequence): AgentJournalRenderItem => ({
      itemId,
      revision: 1,
      body,
      sequence,
      observedAt: 1_000 + sequence,
      turnScope: { kind: 'turn', turnItemId: own('turn') },
      ...(agentId ? { agentId } : {})
    }))
  }
}

const drawn = (turns: readonly Turn[], expanded: boolean) => (
  <TooltipProvider>
    {turns.map((turn) => (
      <BotGroupTurn
        key={turn.operationId}
        hostId="local"
        turn={turn}
        files={null}
        roomLinks={{ onLinkClick: undefined, request: () => {}, rootRef: createRef() }}
        roomRows={new BotGroupTranscriptRows()}
        tabId="room-tab"
        isVisible
        onStop={() => {}}
        onReply={() => {}}
        scrollMessageToTop={() => {}}
        expanded={expanded}
        onToggleExpanded={() => {}}
        readerAtEnd={() => true}
      />
    ))}
  </TooltipProvider>
)

it.each([
  ['a turn', ['one']],
  ['turns that ran side by side', ['one', 'two']]
])(
  'draws the updates of %s in the room as one line each, its subagents among them',
  (_case, ids) => {
    const turns = ids.map(memberTurn)
    const { container, rerender } = render(drawn(turns, false))
    const turnOf = (id: string) =>
      container.querySelector<HTMLElement>(`[data-group-turn="${id}"]`)!
    const folds = (id: string) => [
      ...turnOf(id).querySelectorAll<HTMLElement>('[data-native-chat-bot-fold]')
    ]
    for (const id of ids) {
      expect(folds(id)).toHaveLength(1)
      expect(folds(id)[0]!.textContent).toContain('3 updates')
      expect(turnOf(id).textContent).toContain(`Beds sorted for ${id}.`)
      fireEvent.click(folds(id)[0]!.querySelector('button')!)
      expect(
        [...folds(id)[0]!.querySelectorAll<HTMLElement>('[data-native-chat-bot-fold-member]')].map(
          (member) => member.dataset.nativeChatBotFoldMember
        )
      ).toEqual([`subagent-head:counter-${id}`, `moved-${id}`, `subagent-head:labeller-${id}`])
    }
    // Held open, every row is where it came.
    rerender(drawn(turns, true))
    ids.forEach((id) => expect(folds(id)).toHaveLength(0))
  }
)
