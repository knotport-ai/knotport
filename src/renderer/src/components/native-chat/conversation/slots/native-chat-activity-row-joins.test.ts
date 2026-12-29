import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatOpenedPullRequest } from '../../../../../../shared/native-chat/tools/native-chat-opened-pull-requests'
import {
  nativeChatFootJoinsAbove,
  nativeChatSlotJoinsActivityAbove,
  nativeChatSlotJoinsWaitingAbove
} from './native-chat-activity-row-joins'
import { buildNativeChatTranscriptSlots } from './native-chat-transcript-slots'

let clock = 0
const row = (
  id: string,
  role: NativeChatMessage['role'],
  text: string,
  extra: Partial<NativeChatMessage> = {}
): NativeChatMessage => ({
  id,
  role,
  source: 'transcript',
  timestamp: (clock += 1),
  blocks: [{ type: 'text', text }],
  ...extra
})

const update = (id: string): NativeChatMessage =>
  row(id, 'user', 'Pushed the fix.', {
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: `term_${id}`, terminalHandle: `term_${id}`, knotportSessionId: null },
          name: 'Reviewer',
          relation: 'worker'
        }
      ],
      orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId: null, messages: [] }
    }
  })

const pullRequest: NativeChatOpenedPullRequest = {
  provider: 'github',
  url: 'https://github.com/acme/widgets/pull/858',
  slug: { owner: 'acme', repo: 'widgets' },
  number: 858
}

function slotsOf(
  messages: NativeChatMessage[],
  openedPullRequests?: ReadonlyMap<string, readonly NativeChatOpenedPullRequest[]>,
  turnKeys = messages.map((message) => message.id),
  unfoldBotUpdates = false
) {
  return buildNativeChatTranscriptSlots({
    messages,
    turnKeys,
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: { active: null, completedByTurn: {} },
    turnDiffs: new Map(),
    openedPullRequests,
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    unfoldBotUpdates
  })
}

const joins = (
  slots: ReturnType<typeof slotsOf>,
  index: number,
  markerKey: string | undefined = undefined
) =>
  nativeChatSlotJoinsActivityAbove({
    slot: slots[index]!,
    previous: slots[index - 1],
    timedRowsAfter: undefined,
    markerKey,
    leavesWhole: false
  })

describe('one-line rows across slots', () => {
  it('joins the row below the one the "New" line is drawn above, not that row itself', () => {
    // Each on its own row, as Find shows them.
    const slots = slotsOf([update('a'), update('b'), update('c')], undefined, undefined, true)
    expect(joins(slots, 1, 'b')).toBe(false)
    expect(joins(slots, 2, 'b')).toBe(true)
  })

  it("joins the next one-line row to a turn's opened pull request line", () => {
    const messages = [
      row('ask', 'user', 'Open a PR for the fix.'),
      row('reply', 'assistant', 'Opened it.'),
      update('next')
    ]
    const slots = slotsOf(messages, new Map([['ask', [pullRequest]]]), ['ask', 'ask', 'next'])
    expect(slots.map((slot) => slot.kind === 'message' && slot.followsActivity === true)).toEqual([
      false,
      false,
      true
    ])
    expect(joins(slots, 2)).toBe(true)
  })
})

describe('rows that continue a turn', () => {
  const work = (id: string): NativeChatMessage => ({
    ...row(id, 'assistant', ''),
    blocks: [{ type: 'tool-call', name: 'Read', input: { file_path: 'src/dates.ts' } }]
  })
  const turn = [
    row('ask', 'user', 'Check the date helpers.'),
    work('read'),
    work('grep'),
    row('reply', 'assistant', 'They parse time zones correctly.')
  ]
  const slotsIn = (open: boolean) =>
    buildNativeChatTranscriptSlots({
      messages: turn,
      turnKeys: turn.map(() => 'ask'),
      liveTurnKey: undefined,
      receipts: new Map(),
      turnStatuses: {
        active: null,
        completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 9 } }
      },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(open ? ['ask'] : []),
      isWorking: false,
      lifecycleWorking: false
    })
  const endsBlock = (slots: ReturnType<typeof slotsIn>) =>
    slots.flatMap((slot) =>
      slot.kind === 'message' && slot.drawsMessage
        ? [[slot.message.id, slot.continuesTurn === true, slot.endsBlock === true]]
        : []
    )

  it("keeps the block gap under the prompt's bar and between an open turn's work and its reply", () => {
    // The two reads draw as one work run, headed by the first.
    expect(endsBlock(slotsIn(true))).toEqual([
      ['ask', true, true],
      ['read', true, true],
      ['reply', false, false]
    ])
  })

  // The journal writes task and subagent rows as system rows.
  const kept = (id: string, block: NativeChatMessage['blocks'][number]): NativeChatMessage => ({
    ...row(id, 'system', ''),
    blocks: [block]
  })
  const task = kept('task', {
    type: 'background-task',
    taskId: 'bg-1',
    kind: 'command',
    label: 'Run the parser tests',
    state: 'done'
  })
  const roster = kept('task', {
    type: 'subagent-group',
    groupId: 'ask',
    agents: [
      { id: 'a1', label: 'Review the parser', state: 'completed' },
      { id: 'a2', label: 'Check the layout', state: 'completed' }
    ]
  })

  it("sits a closed turn's kept task or subagent row close above its answer, but not an open turn's", () => {
    for (const keptRow of [task, roster]) {
      const rows = [turn[0]!, keptRow, turn[3]!]
      const flags = (open: boolean) =>
        buildNativeChatTranscriptSlots({
          messages: rows,
          turnKeys: rows.map(() => 'ask'),
          liveTurnKey: undefined,
          receipts: new Map(),
          turnStatuses: {
            active: null,
            completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 9 } }
          },
          turnDiffs: new Map(),
          expandedTurnKeys: new Set(open ? ['ask'] : []),
          isWorking: false,
          lifecycleWorking: false
        }).flatMap((slot) =>
          slot.kind === 'message' && slot.message.id === 'task'
            ? [[slot.continuesTurn === true, slot.endsBlock === true]]
            : []
        )
      expect(flags(false)).toEqual([[true, false]])
      expect(flags(true)).toEqual([[true, true]])
    }
  })

  it("keeps the block gap under the person's prompt when the agent answers in the same turn", () => {
    const rows = [turn[0]!, turn[3]!]
    const slots = buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: rows.map(() => 'ask'),
      liveTurnKey: undefined,
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(),
      isWorking: false,
      lifecycleWorking: false
    })
    expect(endsBlock(slots)).toEqual([
      ['ask', true, true],
      ['reply', false, false]
    ])
  })

  it('gives words and the work under them the block gap in an open turn, either way round', () => {
    const rows = [turn[0]!, row('plan', 'assistant', 'I will read them first.'), ...turn.slice(1)]
    const slots = buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: rows.map(() => 'ask'),
      liveTurnKey: 'ask',
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(['ask']),
      isWorking: true,
      lifecycleWorking: false
    })
    expect(endsBlock(slots)).toEqual([
      ['ask', true, true],
      ['plan', true, true],
      ['read', true, true],
      ['reply', false, false]
    ])
  })

  it('sits the live line close under work, and a block under words', () => {
    const slots = slotsIn(true)
    expect(nativeChatFootJoinsAbove(slots.at(-1), undefined)).toBe(false)
    expect(nativeChatFootJoinsAbove(slots[1], undefined)).toBe(true)
    // Under the prompt it meets the turn's time bar.
    expect(nativeChatFootJoinsAbove(slots[0], undefined)).toBe(true)
    expect(nativeChatFootJoinsAbove(undefined, undefined)).toBe(false)
  })

  it("draws a closed turn's answer close under its bar's own gap", () => {
    expect(endsBlock(slotsIn(false))).toEqual([
      ['ask', true, true],
      ['reply', false, false]
    ])
  })
})

describe('waiting follow-up stack spacing', () => {
  const waitingFollowUp = (id: string, waiting: boolean): NativeChatMessage => ({
    ...row(id, 'user', `follow-up ${id}`),
    botFollowUp: { operationId: `op-${id}`, waiting }
  })

  it('tightens consecutive waiting follow-up pills and relaxes once picked up', () => {
    const slots = slotsOf([
      row('opener', 'user', 'Start'),
      waitingFollowUp('w1', true),
      waitingFollowUp('w2', true),
      waitingFollowUp('w3', false)
    ])
    const joinsWaiting = (index: number, markerKey?: string) =>
      nativeChatSlotJoinsWaitingAbove({
        slot: slots[index]!,
        previous: slots[index - 1],
        timedRowsAfter: undefined,
        markerKey,
        leavesWhole: false
      })
    expect(joinsWaiting(1)).toBe(false)
    expect(joinsWaiting(2)).toBe(true)
    expect(joinsWaiting(2, 'w2')).toBe(false)
    expect(joinsWaiting(3)).toBe(false)
  })
})
