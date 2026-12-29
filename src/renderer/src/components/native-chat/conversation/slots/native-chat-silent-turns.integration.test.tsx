// @vitest-environment happy-dom
// A chat's journal through every step to its drawn rows: message projection, conversation projection,
// turn membership, quiet and silent turns, update strips.
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalTurnLifecycle } from '../../../../../../shared/agent-session/journal/agent-journal-turn-lifecycle'
import { selectStructuredAgentSettledTurns } from '../../../../../../shared/agent-session/view/structured-agent-session-turn-timing'
import type { NativeChatLiveSession } from '../../session/terminal/read/native-chat-live-session-contract'
import { createDesktopStructuredAgentSessionMessageProjection } from '../projection/structured-agent-session-message-projection'
import { useNativeChatTranscriptProjection } from '../projection/use-native-chat-transcript-projection'
import { useNativeChatTurnStatus } from '../turns/use-native-chat-turn-status'
import { buildNativeChatTranscriptSlots } from './native-chat-transcript-slots'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import { nativeChatSlotKey } from './native-chat-transcript-slot-selection'
import { useNativeChatShownRows } from './use-native-chat-shown-rows'
import { useNativeChatTurnMembership } from './use-native-chat-turn-membership'

afterEach(cleanup)

type Row = { id: string; body: AgentJournalItemBody }

const say = (id: string, role: 'user' | 'assistant', text: string): Row => ({
  id,
  body: { kind: 'message', role, blocks: [{ type: 'text', text }] }
})
const mail = (id: string, sender: string, person?: { accountId: string }): Row => ({
  id,
  body: {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: `${sender} finished ${id}.` }],
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: `term_${id}`, terminalHandle: `term_${id}`, knotportSessionId: null },
          name: sender,
          relation: 'worker',
          ...(person ? { person } : {})
        }
      ],
      orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId: null, messages: [] }
    }
  }
})
const step = (id: string, state: 'completed' | 'failed' = 'completed'): Row => ({
  id,
  body: {
    kind: 'tool-call',
    name: 'Read',
    input: { file_path: 'notes/plan.md' },
    callId: id,
    state
  }
})

const WORKED: Partial<AgentJournalTurnLifecycle> = { state: 'completed', outcome: 'success' }

/** A turn's rows, then its record. Without an opener the provider started it by itself. */
function turn(
  id: string,
  rows: readonly Row[],
  end: Partial<AgentJournalTurnLifecycle> = WORKED
): readonly AgentJournalRenderItem[] {
  const opener = rows.find(({ body }) => body.kind === 'message' && body.role === 'user')
  const settled = end.state !== 'running' && end.state !== 'unverifiable'
  const record: Row = {
    id,
    body: {
      kind: 'turn',
      turnId: id,
      state: 'completed',
      userItemId: opener?.id ?? id,
      startedAt: 1_000,
      ...(settled ? { completedAt: 9_000 } : {}),
      ...end
    }
  }
  return [...rows, record].map(({ id: itemId, body }) => ({
    itemId,
    body,
    revision: 1,
    sequence: 0,
    observedAt: 1_000,
    turnScope:
      itemId === opener?.id
        ? { kind: 'thread' as const }
        : { kind: 'turn' as const, turnItemId: id }
  }))
}

function journal(
  ...turns: readonly (readonly AgentJournalRenderItem[])[]
): AgentJournalRenderItem[] {
  return turns.flat().map((item, index) => ({
    ...item,
    sequence: index + 1,
    observedAt: 1_000 * (index + 1)
  }))
}

type DrawnInput = {
  items: AgentJournalRenderItem[]
  botChat: boolean
  /** Turns, by any row of theirs, the reader opened or whose rows are fading out. */
  expanded?: readonly string[]
  leaving?: readonly string[]
}

function useDrawnSlots(
  { items, botChat, expanded = [], leaving = [] }: DrawnInput,
  project: ReturnType<typeof createDesktopStructuredAgentSessionMessageProjection>
): NativeChatTranscriptSlot[] {
  const session: NativeChatLiveSession = {
    messages: project(items, [], []),
    agent: 'claude',
    sessionId: 's1',
    status: 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied'
  }
  const { messages } = useNativeChatTranscriptProjection(session, items, undefined)
  const turnRows = useNativeChatTurnMembership(messages, items, undefined)
  const shown = useNativeChatShownRows(turnRows)
  const turnStatuses = useNativeChatTurnStatus({
    turnKeys: shown.turnKeys,
    liveTurnKey: turnRows.liveTurnKey,
    isWorking: false,
    settledTurns: selectStructuredAgentSettledTurns(items)
  })
  const turnsOf = (rowIds: readonly string[]): ReadonlySet<string> =>
    new Set(
      shown.turnKeys.flatMap((key, index) =>
        key !== undefined && rowIds.includes(shown.messages[index]!.id) ? [key] : []
      )
    )
  return buildNativeChatTranscriptSlots({
    messages: shown.messages,
    turnKeys: shown.turnKeys,
    liveTurnKey: turnRows.liveTurnKey,
    receipts: new Map(),
    turnStatuses,
    turnDiffs: new Map(),
    expandedTurnKeys: turnsOf(expanded),
    leavingTurnKeys: turnsOf(leaving),
    isWorking: false,
    lifecycleWorking: false,
    workers: [],
    botAnswers: botChat,
    botChat
  })
}

/** Each drawn row by its id, a strip as `strip:<ids>`, a turn's bar as `bar:worked` or how it ended. */
function shape(slots: readonly NativeChatTranscriptSlot[]): string[] {
  return slots.flatMap((slot) => {
    if (slot.kind !== 'message') {
      return []
    }
    const row = !slot.drawsMessage
      ? []
      : slot.updates
        ? [`strip:${slot.updates.map(({ id }) => id).join(',')}`]
        : [slot.message.id]
    const verdict = slot.status?.verdict ?? 'success'
    const bar = slot.status ? [`bar:${verdict === 'success' ? 'worked' : verdict}`] : []
    return slot.statusAbove ? [...bar, ...row] : [...row, ...bar]
  })
}

function render(
  items: AgentJournalRenderItem[],
  botChat = true,
  rest: Omit<DrawnInput, 'items' | 'botChat'> = {}
) {
  const project = createDesktopStructuredAgentSessionMessageProjection()
  return renderHook((input: DrawnInput) => useDrawnSlots(input, project), {
    initialProps: { items, botChat, ...rest }
  })
}

const drawn = (items: AgentJournalRenderItem[], botChat = true): string[] =>
  shape(render(items, botChat).result.current)

/** The Reads that draw. The projection can put a step in the row of the words before it. */
function readsDrawn(slots: readonly NativeChatTranscriptSlot[]): string[] {
  return slots.flatMap((slot) =>
    slot.kind === 'message' && slot.drawsMessage
      ? (slot.workRun ?? [slot.message]).flatMap(({ blocks }) =>
          blocks.flatMap((block) =>
            block.type === 'tool-call' && block.name === 'Read' ? [block.name] : []
          )
        )
      : []
  )
}

const ASKED = turn('t-you', [
  say('you', 'user', 'Keep it moving.'),
  say('ok', 'assistant', 'On it.')
])

describe('turns nobody asked for that say nothing', () => {
  it('draws neither bar nor steps for a marker reply and for a turn of steps alone', () => {
    const items = journal(
      ASKED,
      turn('t1', [mail('m1', 'Quill'), step('s1'), say('a1', 'assistant', 'NO_REPLY')]),
      turn('t2', [mail('m2', 'Harbor'), step('s2'), step('s3')]),
      turn('t3', [mail('m3', 'Pip'), say('a3', 'assistant', 'NO_REPLY')])
    )
    expect(drawn(items)).toEqual(['you', 'bar:worked', 'ok', 'strip:m1,m2,m3'])
  })

  it('folds the updates once the last turn between them turns out silent, in the same slot', () => {
    const before = [
      ASKED,
      turn('t1', [mail('m1', 'Quill'), step('s1'), say('a1', 'assistant', 'NO_REPLY')])
    ]
    const running = journal(
      ...before,
      turn('t2', [mail('m2', 'Harbor'), step('s2')], { state: 'running' })
    )
    const { result, rerender } = render(running)
    const slotsBefore = result.current
    rerender({
      items: journal(...before, turn('t2', [mail('m2', 'Harbor'), step('s2')])),
      botChat: true
    })
    expect(shape(result.current)).toEqual(['you', 'bar:worked', 'ok', 'strip:m1,m2'])
    const keyOf = (slots: readonly NativeChatTranscriptSlot[]) =>
      slots.flatMap((slot) =>
        slot.kind === 'message' && (slot.updates ?? [slot.message]).some(({ id }) => id === 'm1')
          ? [nativeChatSlotKey(slot)]
          : []
      )
    expect(keyOf(result.current)).toEqual(keyOf(slotsBefore))
  })

  it('hides a silent turn the provider resumed by itself, and leaves the turn before it alone', () => {
    const items = journal(ASKED, turn('t-resumed', [say('a1', 'assistant', 'NO_REPLY')]))
    expect(drawn(items)).toEqual(['you', 'bar:worked', 'ok'])
  })
})

describe('turns whose bar stays', () => {
  const silent = [mail('m1', 'Quill'), step('s1')]
  const marker = [...silent, say('a1', 'assistant', 'NO_REPLY')]
  it.each([
    ['failed', { state: 'completed', outcome: 'failure' }],
    ['stopped', { state: 'interrupted', outcome: 'cancellation' }],
    ['cut off', { state: 'interrupted' }]
  ] as const)('keeps the bar of a silent turn that %s', (_name, end) => {
    for (const rows of [silent, marker]) {
      const shown = drawn(journal(ASKED, turn('t1', rows, end), turn('t2', [mail('m2', 'Pip')])))
      expect(shown.slice(0, 4)).toEqual(['you', 'bar:worked', 'ok', 'm1'])
      expect(shown.at(4)).toMatch(/^bar:(?!worked)/)
      expect(shown.at(-1)).toBe('m2')
    }
  })

  it.each([{ state: 'running' }, { state: 'unverifiable' }] as const)(
    'hides nothing of a turn that has not settled ($state)',
    (end) => {
      const slots = render(journal(ASKED, turn('t1', silent, end))).result.current
      expect(slots.some((slot) => slot.kind === 'message' && slot.message.id === 's1')).toBe(true)
    }
  )

  it("keeps a person's own silent turn", () => {
    const mine = turn('t1', [say('ask', 'user', 'Tidy the notes.'), step('s1')])
    expect(drawn(journal(ASKED, mine))).toEqual(['you', 'bar:worked', 'ok', 'ask', 'bar:worked'])
  })

  it('keeps every bar outside a bot chat, whose updates then stay apart', () => {
    const items = journal(
      ASKED,
      turn('t1', [mail('m1', 'Quill'), step('s1')]),
      turn('t2', [mail('m2', 'Harbor'), step('s2'), say('a2', 'assistant', 'NO_REPLY')]),
      turn('t3', [mail('m3', 'Pip'), step('s3')])
    )
    expect(drawn(items, false)).toEqual([
      'you',
      'bar:worked',
      'ok',
      'm1',
      'bar:worked',
      'm2',
      'bar:worked',
      'm3',
      'bar:worked'
    ])
  })
})

const QUIET = say('quiet', 'assistant', 'NO_REPLY')
const edit: Row = {
  id: 'edit',
  body: {
    kind: 'tool-call',
    name: 'Edit',
    input: { file_path: 'notes/plan.md', old_string: 'one', new_string: 'two' },
    callId: 'edit',
    state: 'completed'
  }
}
const click: Row = {
  id: 'click',
  body: {
    kind: 'message',
    role: 'user',
    origin: 'card-answer',
    blocks: [{ type: 'text', text: 'Connect it.' }]
  }
}
const failedHook: Row = {
  id: 'hook',
  body: {
    kind: 'message',
    role: 'system',
    blocks: [
      {
        type: 'text',
        text: 'The check hook failed.',
        tone: 'error',
        providerFrame: {
          provider: 'claude',
          kind: 'message:system:hook_response',
          payload: { head: '', byteLength: 0, digest: '', truncated: false }
        }
      }
    ]
  }
}
const plan: Row = {
  id: 'plan',
  body: {
    kind: 'message',
    role: 'assistant',
    blocks: [{ type: 'text', text: '1. Merge the notes.', presentation: 'plan-document' }]
  }
}
const openQuestion: Row = {
  id: 'open-question',
  body: {
    kind: 'bot-item-note',
    noteId: 'n1',
    by: 'bot',
    entries: [
      {
        uid: 'item-7',
        number: 7,
        title: 'Export default',
        status: 'working',
        event: 'commented',
        text: 'Ship on Tuesday?',
        question: { id: 'e4', text: 'Ship on Tuesday?' }
      },
      {
        uid: 'item-7',
        number: 7,
        title: 'Export default',
        status: 'needs_you',
        event: 'status',
        from: 'working',
        to: 'needs_you'
      }
    ]
  }
}

// One rule for both ways a turn goes quiet: the marker takes back no more than a wordless end does.
describe.each([
  ['on the quiet marker', [QUIET]],
  ['without a word', []]
])('a turn that ends %s', (_end, ending) => {
  const PREFIX = ['you', 'bar:worked', 'ok']
  const report = mail('m1', 'Quill')

  it.each<[string, readonly Row[], readonly string[]]>([
    ['a failed step', [step('s1', 'failed')], ['m1', 'bar:worked']],
    ['a file change', [edit, step('s1')], ['m1', 'bar:worked']],
    ['a failed hook', [step('s1'), failedHook], ['m1', 'bar:worked', 'hook']],
    ['a plan', [plan, step('s1')], ['m1', 'bar:worked', 'plan']],
    ['a question still open', [openQuestion, step('s1')], ['m1', 'bar:worked', 'open-question']],
    [
      'words with a step after them',
      [say('words', 'assistant', 'Merged the notes and tagged the build.'), step('s1')],
      ['m1', 'bar:worked', 'words']
    ]
  ])('keeps its bar over %s, which still opens', (_what, rows, kept) => {
    const items = journal(ASKED, turn('t1', [report, ...rows, ...ending]))
    expect(drawn(items)).toEqual([...PREFIX, ...kept])
    // Nothing of it is on its way out.
    expect(shape(render(items, true, { leaving: ['m1'] }).result.current)).toEqual([
      ...PREFIX,
      ...kept
    ])
    expect(readsDrawn(render(items, true, { expanded: ['m1'] }).result.current)).toEqual(['Read'])
  })

  it.each<[string, Row]>([
    ['a click on a card', click],
    ['a person writing through their agent', mail('handoff', 'Maren', { accountId: 'acct-maren' })]
  ])('keeps its bar behind %s', (_what, opener) => {
    const items = journal(ASKED, turn('t1', [opener, step('s1'), ...ending]), [
      ...turn('t2', [mail('m2', 'Pip')]),
      ...turn('t3', [mail('m3', 'Harbor')])
    ])
    const shown = drawn(items)
    expect(shown.filter((entry) => entry === 'bar:worked')).toHaveLength(2)
    expect(shown.at(-1)).toBe('strip:m2,m3')
    expect(readsDrawn(render(items, true, { expanded: ['s1'] }).result.current)).toEqual(['Read'])
  })

  it('keeps the bar of a turn that began on a page not loaded yet, until it is', () => {
    const rest = turn('t9', [mail('m9', 'Pip')])
    const lastPage = (opener: Row) => {
      const whole = journal(turn('t1', [opener, step('s1'), step('s2'), ...ending]), rest)
      return { whole, page: whole.slice(1) }
    }
    const asked = lastPage(say('ask', 'user', 'Tidy the notes.'))
    const mine = render(asked.page)
    expect(shape(mine.result.current)).toEqual(['bar:worked', 'm9'])
    mine.rerender({ items: asked.whole, botChat: true })
    expect(shape(mine.result.current)).toEqual(['ask', 'bar:worked', 'm9'])

    const told = lastPage(report)
    const quiet = render(told.page)
    expect(shape(quiet.result.current)).toEqual(['bar:worked', 'm9'])
    quiet.rerender({ items: told.whole, botChat: true })
    expect(shape(quiet.result.current)).toEqual(['strip:m1,m9'])
  })
})

it('keeps the step a quiet marker shares its row with', () => {
  const mixed: Row = {
    id: 'mixed',
    body: {
      kind: 'message',
      role: 'assistant',
      blocks: [
        { type: 'tool-call', name: 'Read', input: { file_path: 'notes/plan.md' } },
        { type: 'text', text: 'NO_REPLY' }
      ]
    }
  }
  const items = journal(ASKED, turn('t1', [say('ask', 'user', 'Tidy the notes.'), mixed]))
  const open = render(items, true, { expanded: ['ask'] }).result.current
  const row = open.find((slot) => slot.kind === 'message' && slot.message.id === 'mixed')
  expect(row?.kind === 'message' && row.message.blocks.map(({ type }) => type)).toEqual([
    'tool-call'
  ])
})
