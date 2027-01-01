import { describe, expect, it } from 'vitest'
import type {
  NativeChatBlock,
  NativeChatMessage,
  NativeChatSubagentState
} from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type { NativeChatSubagentHead } from '../../subagents/native-chat-subagent-scope'
import { nativeChatSlotIndexOf, nativeChatSlotKey } from './native-chat-transcript-slot-selection'
import { nativeChatTimelineItems } from '../../viewport/timeline/native-chat-timeline-items'
import {
  buildNativeChatTranscriptSlots,
  type NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
import { createNativeChatStreamedTranscript } from './native-chat-transcript-streamed-slots'

const TURN = 'you'
const WORKED = { startedAt: 0, thinking: false, workedSeconds: 43 }

const row = (
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatBlock[] | string,
  extra: Partial<NativeChatMessage> = {}
): NativeChatMessage => ({
  id,
  role,
  source: 'transcript',
  timestamp: 1,
  blocks: typeof blocks === 'string' ? [{ type: 'text', text: blocks }] : blocks,
  ...extra
})
const you = () => row(TURN, 'user', 'Plan the spring beds.')
const says = (id: string, text = `Said ${id}.`) => row(id, 'assistant', text)
const step = (id: string) =>
  row(id, 'assistant', [
    { type: 'tool-call', name: 'Read', callId: id, input: { path: id }, state: 'completed' },
    { type: 'tool-result', callId: id, output: 'ok' }
  ])
const soul = (id = 'soul') =>
  row(id, 'system', [
    {
      type: 'text',
      text: 'Updated soul applied',
      presentation: 'bot-context',
      botContext: { botId: 'bot-moss', changed: ['soul'] }
    }
  ])
const moved = (id: string, to: 'working' | 'done' | 'needs_you' = 'working') =>
  row(id, 'system', [], {
    botItemNote: {
      noteId: id,
      by: 'bot',
      entries: [
        { uid: `u-${id}`, number: 7, title: id, status: to, event: 'status', from: 'planned', to }
      ]
    }
  })
const mail = (id: string) =>
  row(id, 'user', `Report ${id}.`, {
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: `term_${id}`, terminalHandle: null, knotportSessionId: null },
          name: 'Quill',
          relation: 'worker'
        }
      ],
      orchestration: null
    }
  })
const roster = (id: string, ...states: NativeChatSubagentState[]) =>
  row(id, 'system', [
    {
      type: 'subagent-group',
      groupId: id,
      agents: states.map((state, index) => ({
        id: `${id}-${index}`,
        label: `Helper ${index}`,
        state
      }))
    }
  ])
const failure = (id: string) =>
  row(id, 'system', [{ type: 'text', text: 'The build failed.', tone: 'error' }])
/** The rows in the order given, a second apart. */
const inOrder = (...rows: NativeChatMessage[]): NativeChatMessage[] =>
  rows.map((message, index) => ({ ...message, timestamp: (index + 1) * 1000 }))
/** A subagent no roster names, whose first row came right before `before`. */
const headBefore = (
  before: NativeChatMessage,
  agentId: string,
  state: NativeChatSubagentState = 'completed'
): NativeChatSubagentHead => ({
  agentId,
  entry: { id: agentId, label: `Helper ${agentId}`, state },
  first: {
    message: { ...says(`first-${agentId}`), timestamp: before.timestamp! - 500 },
    turnKey: TURN
  }
})

function input(
  messages: NativeChatMessage[],
  extra: Partial<NativeChatTranscriptSlotsInput> = {}
): NativeChatTranscriptSlotsInput {
  return {
    messages,
    turnKeys: messages.map(() => TURN),
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: { active: null, completedByTurn: { [TURN]: WORKED } },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    workers: [],
    botChat: true,
    botAnswers: true,
    ...extra
  }
}
const slotsOf = (
  messages: NativeChatMessage[],
  extra?: Partial<NativeChatTranscriptSlotsInput>
): NativeChatTranscriptSlot[] => buildNativeChatTranscriptSlots(input(messages, extra))

/** What each slot draws, its turn's bar as `|`. */
function shape(slots: readonly NativeChatTranscriptSlot[]): string[] {
  return slots.flatMap((slot) => {
    if (slot.kind === 'subagent') {
      return [`head:${slot.agentId}`]
    }
    const own = slot.updates
      ? [`strip:${slot.updates.map(({ id }) => id).join(',')}`]
      : slot.workRun
        ? [`run:${slot.workRun.map(({ id }) => id).join(',')}`]
        : slot.drawsMessage
          ? [slot.message.id]
          : []
    const bar = slot.status ? ['|'] : []
    return slot.statusAbove ? [...bar, ...own] : [...own, ...bar]
  })
}

/** A turn with an update of each kind between its steps and narration. */
const longTurn = () => {
  const rows = inOrder(
    you(),
    soul(),
    says('n1'),
    step('c1'),
    moved('i1'),
    says('n2'),
    step('c2'),
    mail('m1'),
    step('c3'),
    says('reply')
  )
  return { rows, heads: [headBefore(rows[6]!, 'a1')] }
}

describe("a settled turn's updates", () => {
  it('draw as one strip under its bar wherever they came, subagents among them', () => {
    const { rows, heads } = longTurn()
    const slots = slotsOf(rows, { subagentHeads: heads })
    expect(shape(slots)).toEqual([TURN, '|', 'strip:i1,subagent-head:a1,m1', 'reply'])
    // One line, less the reply's pull into the gap under it.
    expect(slots[1]).toMatchObject({ estimatedHeight: 24 - 8, continuesTurn: true })
  })

  it('stay where they came while the turn runs and while the reader holds it open', () => {
    const { rows, heads } = longTurn()
    const inPlace = [
      TURN,
      '|',
      'soul',
      'n1',
      'c1',
      'i1',
      'n2',
      'head:a1',
      'c2',
      'm1',
      'c3',
      'reply'
    ]
    expect(
      shape(slotsOf(rows, { subagentHeads: heads, expandedTurnKeys: new Set([TURN]) }))
    ).toEqual(inPlace)
    expect(
      shape(
        slotsOf(rows, {
          subagentHeads: heads,
          liveTurnKey: TURN,
          isWorking: true,
          turnStatuses: { active: { ...WORKED, workedSeconds: null }, completedByTurn: {} }
        })
      )
    ).toEqual(inPlace)
  })

  it('stand apart where they came while Find looks through them', () => {
    const { rows, heads } = longTurn()
    const slots = slotsOf(rows, { subagentHeads: heads, unfoldBotUpdates: true, botChat: false })
    expect(shape(slots)).toEqual([TURN, '|', 'i1', 'head:a1', 'm1', 'reply'])
  })

  it('leave a lone one its place and its own line', () => {
    expect(shape(slotsOf(inOrder(you(), says('n1'), says('reply'), moved('i1'))))).toEqual([
      TURN,
      '|',
      'n1',
      'reply',
      'i1'
    ])
  })

  it('never take what the turn leaves the reader', () => {
    const asked = moved('asks', 'needs_you')
    const rows = inOrder(
      you(),
      moved('i1'),
      asked,
      moved('i2'),
      says('reply'),
      moved('i3'),
      mail('last')
    )
    const turnDiffs = new Map([[TURN, { files: [], added: 3, removed: 1, truncated: false }]])
    const openedPullRequests = new Map([
      [
        TURN,
        [
          {
            provider: 'github',
            url: 'https://code.example.test/team/beds/pull/9',
            slug: { owner: 'team', repo: 'beds' },
            number: 9
          } as const
        ]
      ]
    ])
    const slots = slotsOf(rows, { turnDiffs, openedPullRequests })
    expect(shape(slots)).toEqual([
      TURN,
      '|',
      'strip:i1,i2,i3',
      'asks',
      'reply',
      // It carries the turn's changed files and pull request, which stay last.
      'last'
    ])
    expect(slots.at(-1)).toMatchObject({
      turnDiff: turnDiffs.get(TURN),
      openedPullRequests: openedPullRequests.get(TURN)
    })
  })

  it('leave the error a turn ended on in view', () => {
    const rows = inOrder(you(), moved('i1'), step('c1'), moved('i2'), failure('failed'))
    expect(shape(slotsOf(rows))).toEqual([TURN, '|', 'strip:i1,i2', 'failed'])
  })

  it('leave a subagent that failed or still works its own row', () => {
    const rows = inOrder(
      you(),
      moved('i1'),
      roster('done', 'completed', 'stopped'),
      roster('mixed', 'completed', 'failed'),
      roster('busy', 'working'),
      says('reply')
    )
    const slots = slotsOf(rows, {
      subagentHeads: [
        headBefore(rows[5]!, 'a-failed', 'failed'),
        headBefore(rows[5]!, 'a-busy', 'working')
      ]
    })
    expect(shape(slots)).toEqual([
      TURN,
      '|',
      'strip:i1,done',
      'mixed',
      'busy',
      'head:a-failed',
      'head:a-busy',
      'reply'
    ])
  })

  it('stay below what a person says in the turn', () => {
    const rows = inOrder(
      you(),
      moved('i1'),
      says('n1'),
      moved('i2'),
      row('steer', 'user', 'Leave bed 2 as it is.'),
      moved('i3'),
      step('c1'),
      moved('i4'),
      says('reply')
    )
    expect(shape(slotsOf(rows))).toEqual([
      TURN,
      '|',
      'strip:i1,i2',
      'n1',
      'steer',
      'strip:i3,i4',
      'reply'
    ])
  })

  it('go under a bar drawn above the first of them, and never join the turn before', () => {
    const rows = inOrder(
      mail('before1'),
      mail('before2'),
      moved('i0'),
      step('c1'),
      moved('i1'),
      says('reply')
    )
    const slots = slotsOf(rows, {
      turnKeys: ['t0', 't0', TURN, TURN, TURN, TURN]
    })
    expect(shape(slots)).toEqual(['strip:before1,before2', '|', 'strip:i0,i1', 'reply'])
    // The bar, the gap under it and the strip, less the reply's pull.
    expect(slots[1]).toMatchObject({
      statusAbove: true,
      status: WORKED,
      estimatedHeight: 24 + 16 + 24 - 8
    })
  })

  it('keep to their own side of a row placed by its time', () => {
    const rows = inOrder(
      you(),
      moved('i1'),
      step('c1'),
      moved('i2'),
      says('n1'),
      moved('i3'),
      moved('i4'),
      says('reply')
    )
    const slots = slotsOf(rows, {
      timedRows: [{ key: 'call', at: rows[3]!.timestamp! + 500 }]
    })
    expect(shape(slots)).toEqual([TURN, '|', 'i1', 'i2', 'strip:i3,i4', 'n1', 'reply'])
  })

  it('are found by their own ids, a subagent by its head, and add no timeline tick of their own', () => {
    const { rows, heads } = longTurn()
    const stream = createNativeChatStreamedTranscript()
    const live = input(rows, { subagentHeads: heads, expandedTurnKeys: new Set([TURN]) })
    stream(live, rows, rows)
    const settled = input(rows, { subagentHeads: heads })
    const { slots } = stream(settled, rows, rows)
    const strip = slots.findIndex((slot) => slot.kind === 'message' && slot.updates)
    for (const id of ['i1', 'm1', 'subagent-head:a1']) {
      expect(nativeChatSlotIndexOf(slots, id)).toBe(strip)
    }
    expect(new Set(slots.map(nativeChatSlotKey)).size).toBe(slots.length)
    // A rebuild hands the open fold the members it already draws.
    const again = stream({ ...settled }, rows, rows).slots[strip]!
    expect(again.kind === 'message' && again.updates).toBe(
      slots[strip]!.kind === 'message' && slots[strip]!.updates
    )
    const ticks = nativeChatTimelineItems(
      slots,
      { agent: 'Moss', you: 'You', other: () => null, imageOnly: 'Image', empty: 'Message' },
      { botChat: true, awaitingInput: false }
    )
    expect(ticks.map(({ id }) => id)).toEqual([TURN, 'reply'])
  })

  it('keep the tick of a question answered among them, at the strip that now holds it', () => {
    const answered = {
      ...moved('asked', 'needs_you'),
      answeredAsks: [{ uid: 'beds', question: 'Beans or peas?' }]
    }
    const rows = inOrder(you(), moved('i1'), answered, step('c1'), moved('i2'), says('reply'))
    const ticksOf = (expandedTurnKeys: ReadonlySet<string>) => {
      const slots = slotsOf(rows, { expandedTurnKeys })
      const ticks = nativeChatTimelineItems(
        slots,
        { agent: 'Moss', you: 'You', other: () => null, imageOnly: 'Image', empty: 'Message' },
        { botChat: true, awaitingInput: false }
      )
      return { slots, ticks }
    }
    const open = ticksOf(new Set([TURN])).ticks
    const { slots, ticks } = ticksOf(new Set())
    expect(shape(slots)).toEqual([TURN, '|', 'strip:i1,asked,i2', 'reply'])
    expect(ticks.map(({ id }) => id)).toEqual(open.map(({ id }) => id))
    expect(ticks[1]).toEqual({
      id: 'asked',
      rowId: 'asked',
      slotIndex: nativeChatSlotIndexOf(slots, 'asked'),
      timestamp: rows[2]!.timestamp,
      senderKey: 'agent',
      senderName: 'Moss',
      text: 'Beans or peas?',
      decision: 'settled',
      inUpdates: true
    })
  })

  it('give every row its own key when a turn first drawn folded is opened and folded again', () => {
    const rows = inOrder(you(), step('c1'), moved('i1'), step('c2'), moved('i2'), says('reply'))
    const subagentHeads = [headBefore(rows[1]!, 'a1')]
    const draw = createNativeChatStreamedTranscript()
    const drawn = (expandedTurnKeys: ReadonlySet<string>) => {
      const slots = draw(input(rows, { subagentHeads, expandedTurnKeys }), rows, rows).slots
      return { shape: shape(slots), keys: slots.map(nativeChatSlotKey), slots }
    }
    const folded = drawn(new Set())
    expect(folded.shape).toEqual([TURN, '|', 'strip:subagent-head:a1,i1,i2', 'reply'])
    const opened = drawn(new Set([TURN]))
    expect(opened.shape).toContain('head:a1')
    expect(new Set(opened.keys).size).toBe(opened.keys.length)
    // What the reader holds on to is found again in either state, at its own row.
    for (const [index, key] of opened.keys.entries()) {
      expect(nativeChatSlotIndexOf(opened.slots, key)).toBe(index)
    }
    expect(opened.keys).toContain(folded.keys[1])
    const again = drawn(new Set())
    expect(again.shape).toEqual(folded.shape)
    expect(again.keys).toEqual(folded.keys)
    for (const id of ['subagent-head:a1', 'i1', 'i2']) {
      expect(nativeChatSlotIndexOf(again.slots, id)).toBe(1)
    }
  })

  it('keep the key of the row the reader saw when a turn first drawn open folds', () => {
    const rows = inOrder(you(), step('c1'), moved('i1'), step('c2'), moved('i2'), says('reply'))
    const subagentHeads = [headBefore(rows[1]!, 'a1')]
    const draw = createNativeChatStreamedTranscript()
    const keys = (expanded: string[]) =>
      draw(
        input(rows, { subagentHeads, expandedTurnKeys: new Set(expanded) }),
        rows,
        rows
      ).slots.map(nativeChatSlotKey)
    expect(keys([TURN])).toContain('subagent-head:a1')
    expect(keys([])[1]).toBe('subagent-head:a1')
  })

  it('hold outside a bot chat too, and across strips of only subagents', () => {
    const rows = inOrder(you(), step('c1'), says('reply'))
    const slots = slotsOf(rows, {
      botChat: false,
      botAnswers: false,
      subagentHeads: [headBefore(rows[1]!, 'a1'), headBefore(rows[2]!, 'a2')]
    })
    expect(shape(slots)).toEqual([TURN, '|', 'strip:subagent-head:a1,subagent-head:a2', 'reply'])
  })
})
