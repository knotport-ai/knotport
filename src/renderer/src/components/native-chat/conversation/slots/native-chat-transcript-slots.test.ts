import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  buildNativeChatTranscript,
  buildNativeChatTranscriptSlots
} from './native-chat-transcript-slots'
import { withStreamedRows } from './native-chat-transcript-streamed-slots'
import { DEFAULT_ROW_TYPOGRAPHY } from '../../viewport/virtualization/native-chat-row-height-estimate'

let clock = 0
const row = (
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatMessage['blocks']
): NativeChatMessage => ({ id, role, source: 'transcript', timestamp: (clock += 1), blocks })

const say = (id: string, role: NativeChatMessage['role'], text: string) =>
  row(id, role, [{ type: 'text', text }])
const run = (id: string, command: string) =>
  row(id, 'assistant', [
    { type: 'tool-call', name: 'Bash', input: { command }, callId: id, state: 'completed' }
  ])

// A bot's turn that only runs commands, waiting quietly between them.
const messages = [
  say('ask', 'user', 'Build and test the release.'),
  run('build', 'pnpm build &'),
  say('wait-1', 'assistant', '\n\nNO_REPLY'),
  run('test', 'pnpm test &'),
  say('wait-2', 'assistant', '\n\nNO_REPLY\n')
]

function slots({ botAnswers, working }: { botAnswers: boolean; working: boolean }) {
  return buildNativeChatTranscriptSlots({
    messages,
    turnKeys: messages.map(() => 'ask'),
    liveTurnKey: 'ask',
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: working ? {} : { ask: { startedAt: 0, thinking: false, workedSeconds: 30 } }
    },
    turnDiffs: new Map(),
    // Unfolded, so the settled turn's rows all show.
    expandedTurnKeys: new Set(['ask']),
    isWorking: working,
    lifecycleWorking: false,
    botAnswers
  })
}

function drawn(options: { botAnswers: boolean; working: boolean }): string[][] {
  return slots(options).flatMap((slot) =>
    slot.kind === 'message' && slot.drawsMessage
      ? [(slot.workRun ?? [slot.message]).map((message) => message.id)]
      : []
  )
}

it("takes no row for a bot's marker-only answers while its turn works, so its calls stay one run", () => {
  expect(drawn({ botAnswers: true, working: true })).toEqual([['ask'], ['build', 'test']])
  // Elsewhere an agent's words draw as written.
  expect(drawn({ botAnswers: false, working: true })).toEqual([
    ['ask'],
    ['build'],
    ['wait-1'],
    ['test'],
    ['wait-2']
  ])
})

it("keeps the live run's frontier on its calls when the turn's last answer is marker-only", () => {
  const live = slots({ botAnswers: true, working: true }).find(
    (slot) => slot.kind === 'message' && slot.workRun !== undefined
  )
  expect(live?.kind === 'message' && live.trailingRun).toBe(true)
})

it('keeps only the settled turn\'s last marker-only answer, which reads "Nothing to report"', () => {
  expect(drawn({ botAnswers: true, working: false })).toEqual([
    ['ask'],
    ['build', 'test'],
    ['wait-2']
  ])
})

it("keeps the side chat's fork on the newest turn when its only reply is a hidden marker", () => {
  const rows = [
    say('hi', 'user', 'Hi.'),
    say('hello', 'assistant', 'Hello.'),
    say('post', 'user', 'Comment on the PR.'),
    run('comment', 'gh pr comment 7 --body done'),
    say('posted', 'assistant', 'NO_REPLY')
  ].map((message, index) => ({ ...message, journalPosition: { sequence: index + 1, index: 0 } }))
  const { slots, forkPoint } = buildNativeChatTranscript({
    messages: rows,
    turnKeys: ['hi', 'hi', 'post', 'post', 'post'],
    liveTurnKey: 'post',
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: {
        hi: { startedAt: 0, thinking: false, workedSeconds: 2 },
        post: { startedAt: 0, thinking: false, workedSeconds: 5 }
      }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    botAnswers: true,
    forkOffer: {
      chat: {
        support: { kind: 'known', fork: 'checkpoint' },
        contextFloorSequence: 0,
        forkableItemIds: new Set(['hello', 'posted'])
      },
      latestTurnKey: 'post'
    }
  })
  expect(forkPoint).toEqual({ kind: 'ready', throughItemId: 'posted' })
  // The older reply is not drawn as the newest one.
  const hello = slots.find((slot) => slot.kind === 'message' && slot.message.id === 'hello')
  expect(hello?.kind === 'message' && hello.latestResponse).toBeFalsy()
})

it('folds the narration of a settled turn that acted and then answered only the marker, as before it hid', () => {
  const rows = [
    say('ask', 'user', 'Review the open PRs.'),
    say('plan', 'assistant', "I'll check the open PRs."),
    run('comment', 'gh pr comment 7 --body done'),
    say('posted', 'assistant', 'NO_REPLY')
  ]
  const shown = buildNativeChatTranscriptSlots({
    messages: rows,
    turnKeys: rows.map(() => 'ask'),
    liveTurnKey: 'ask',
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 5 } }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    botAnswers: true
  }).flatMap((slot) => (slot.kind === 'message' && slot.drawsMessage ? [slot.message.id] : []))
  expect(shown).toEqual(['ask'])
})

it('builds again when a streamed answer becomes, or stops being, only the marker', () => {
  const growing = (text: string) => [...messages.slice(0, 2), say('wait-1', 'assistant', text)]
  const build = (rows: NativeChatMessage[]) =>
    buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: rows.map(() => 'ask'),
      liveTurnKey: 'ask',
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(),
      isWorking: true,
      lifecycleWorking: false,
      botAnswers: true
    })
  const partial = growing('NO_RE')
  const marker = growing('NO_REPLY')
  expect(withStreamedRows(build(partial), partial, marker)).toBeNull()
  expect(withStreamedRows(build(marker), marker, growing('NO_REPLY then more'))).toBeNull()
})

it('charges the action row to the latest reply, and to earlier ones only where nothing hovers', () => {
  const reply = say('reply', 'assistant', 'Done, six tests added.')
  const estimateOf = (
    rows: NativeChatMessage[],
    extra: { inSubagentSheet?: boolean; noHover?: boolean } = {}
  ) => {
    let turn = ''
    return buildNativeChatTranscriptSlots({
      inSubagentSheet: extra.inSubagentSheet,
      typography: { ...DEFAULT_ROW_TYPOGRAPHY, noHover: extra.noHover },
      messages: rows,
      turnKeys: rows.map((message) => (turn = message.role === 'user' ? message.id : turn)),
      liveTurnKey: undefined,
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(),
      isWorking: false,
      lifecycleWorking: false
    }).find((slot) => slot.kind === 'message' && slot.message.id === 'reply')!.estimatedHeight
  }
  const ask = say('ask', 'user', 'Add tests for the date helpers.')
  const later = [say('next', 'user', 'Thanks.'), say('next-reply', 'assistant', 'You are welcome.')]
  // The one-line reply's 24px minimum and its 20px action row.
  expect(estimateOf([ask, reply])).toBe(24 + 20)
  // A prompt alone leaves the reply the latest one.
  expect(estimateOf([ask, reply, later[0]!])).toBe(24 + 20)
  // A later reply leaves it showing its row over the gap below, where a pointer hovers.
  expect(estimateOf([ask, reply, ...later])).toBe(24)
  expect(estimateOf([ask, reply, ...later], { noHover: true })).toBe(24 + 20)
  // A subagent's sheet draws no action row, so its replies are not charged one.
  expect(estimateOf([ask, reply], { inSubagentSheet: true })).toBe(24)
})

const thought = (id: string, text: string) => say(id, 'reasoning', text)

/** A working turn's slots, its rows drawn as the reader sees them live. */
function liveSlots(rows: NativeChatMessage[], everyStep = false) {
  return buildNativeChatTranscriptSlots({
    typography: { ...DEFAULT_ROW_TYPOGRAPHY, everyStep },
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
}
const drawnLive = (rows: NativeChatMessage[]) =>
  liveSlots(rows).flatMap((slot) =>
    slot.kind === 'message' && slot.drawsMessage
      ? [(slot.workRun ?? [slot.message]).map((message) => message.id)]
      : []
  )

it('keeps the calls around a thought without words one run, and gives the thought no row', () => {
  const [ask, build, , test] = messages
  expect(drawnLive([ask!, build!, thought('blank', '…'), test!])).toEqual([
    ['ask'],
    ['build', 'test']
  ])
  expect(drawnLive([ask!, thought('blank', '  ')])).toEqual([['ask']])
  // Words make it a step of the run, and a line of its own with no call beside it.
  expect(drawnLive([ask!, build!, thought('words', 'Test it next.'), test!])).toEqual([
    ['ask'],
    ['build', 'words', 'test']
  ])
  expect(drawnLive([ask!, thought('words', 'Build it first.')])).toEqual([['ask'], ['words']])
})

it('builds again when a streamed thought first says something', () => {
  const rows = (text: string) => [messages[0]!, thought('words', text)]
  const blank = rows('')
  const first = rows('Build')
  expect(withStreamedRows(liveSlots(blank), blank, first)).toBeNull()
  expect(withStreamedRows(liveSlots(first), first, rows('Build it first.'))).not.toBeNull()
})

it('charges a run one line, or each of its steps where every step shows', () => {
  const rows = [messages[0]!, run('one', 'ls'), run('two', 'ls notes'), run('three', 'pnpm test')]
  const heightOf = (everyStep: boolean) =>
    liveSlots(rows, everyStep).find((slot) => slot.kind === 'message' && slot.message.id === 'one')!
      .estimatedHeight
  expect(heightOf(false)).toBe(24)
  expect(heightOf(true)).toBe(24 + 6 + 3 * 28)
})
