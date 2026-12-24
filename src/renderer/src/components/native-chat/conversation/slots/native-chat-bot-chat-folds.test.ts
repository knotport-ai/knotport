import { projectBotChatDecisions } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { BotItemNoteView } from '../../../../../../shared/bots/bot-item-note'
import type { OrchestrationSessionWorker } from '../../../../../../shared/orchestration-session-workers'
import { buildNativeChatTranscriptSlots } from './native-chat-transcript-slots'
import { nativeChatSlotIndexOf, nativeChatSlotKey } from './native-chat-transcript-slot-selection'
import { nativeChatBotFoldCount, nativeChatBotFoldKey } from './native-chat-bot-chat-folds'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import { createNativeChatStreamedTranscript } from './native-chat-transcript-streamed-slots'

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

/** Mail from another bot's agent. */
const mail = (id: string, sender = 'Quill', dispatchId: string | null = null): NativeChatMessage =>
  row(id, 'user', `${sender} says ${id}.`, {
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: `term_${id}`, terminalHandle: `term_${id}`, knotportSessionId: null },
          name: sender,
          relation: 'worker'
        }
      ],
      orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId, messages: [] }
    }
  })

const note = (id: string, view: BotItemNoteView): NativeChatMessage => ({
  ...row(id, 'system', ''),
  blocks: [],
  botItemNote: view
})

const ITEM = { uid: 'item-7', number: 7, title: 'Export default' }

const commentNote = (id: string): NativeChatMessage =>
  note(id, {
    noteId: id,
    by: 'bot',
    entries: [{ ...ITEM, status: 'working', event: 'commented', text: 'Looked into it.' }]
  })

const moveNote = (id: string): NativeChatMessage =>
  note(id, {
    noteId: id,
    by: 'owner',
    entries: [{ ...ITEM, status: 'canceled', event: 'status', from: 'working', to: 'canceled' }]
  })

const askNote = (id: string, questionId?: string): NativeChatMessage =>
  note(id, {
    noteId: id,
    by: 'bot',
    entries: [
      {
        ...ITEM,
        status: 'working',
        event: 'commented',
        text: 'CSV or JSON?',
        ...(questionId ? { question: { id: questionId, text: 'CSV or JSON?' } } : {})
      },
      { ...ITEM, status: 'needs_you', event: 'status', from: 'working', to: 'needs_you' }
    ]
  })

const NO_WORKERS: OrchestrationSessionWorker[] = []

function slotInput(
  messages: NativeChatMessage[],
  {
    botChat = true,
    workers = NO_WORKERS,
    timedRows,
    foldedRequestMail,
    unfoldBotUpdates
  }: Pick<
    NativeChatTranscriptSlotsInput,
    'botChat' | 'workers' | 'timedRows' | 'foldedRequestMail' | 'unfoldBotUpdates'
  > = {}
): NativeChatTranscriptSlotsInput {
  return {
    messages,
    turnKeys: messages.map((message) => message.id),
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: { active: null, completedByTurn: {} },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    workers,
    botAnswers: botChat,
    botChat,
    unfoldBotUpdates,
    timedRows,
    foldedRequestMail
  }
}

function slotsOf(
  messages: NativeChatMessage[],
  options?: Parameters<typeof slotInput>[1]
): NativeChatTranscriptSlot[] {
  return buildNativeChatTranscriptSlots(slotInput(messages, options))
}

/** Each drawn row: a fold as `fold:<member ids>`, a card as `needs-you:<uids>`, else its id. */
function shape(slots: readonly NativeChatTranscriptSlot[]): string[] {
  return slots.flatMap((slot) => {
    if (slot.kind !== 'message' || !slot.drawsMessage) {
      return []
    }
    if (slot.updates) {
      return [`fold:${slot.updates.map((message) => message.id).join(',')}`]
    }
    if (slot.needsYou) {
      return [`needs-you:${slot.needsYou.map((item) => item.uid).join(',')}`]
    }
    return [slot.message.id]
  })
}

it('leaves item bookkeeping out of a bot chat, and keeps it elsewhere', () => {
  const messages = [row('you', 'user', 'Watch the release.'), commentNote('n1'), moveNote('n2')]
  expect(shape(slotsOf(messages))).toEqual(['you'])
  expect(shape(slotsOf(messages, { botChat: false }))).toContain('n1')
})

it('keeps one task anchor across legacy, replacement, reply, and cancellation records', () => {
  const first = askNote('first-ask', 'e1')
  const legacy = askNote('ambiguous-ask')
  const current = askNote('current-ask', 'e4')
  const answer = note('reply', {
    noteId: 'reply',
    by: 'owner',
    entries: [{ ...ITEM, status: 'working', event: 'commented', text: 'CSV' }]
  })
  const cards = (messages: NativeChatMessage[]) =>
    slotsOf(messages).flatMap((slot) => (slot.kind === 'message' ? (slot.needsYou ?? []) : []))
  const expected = [
    expect.objectContaining({
      uid: ITEM.uid,
      questionId: 'e4',
      question: 'CSV or JSON?',
      intent: 'decision'
    })
  ]
  expect(shape(slotsOf([mail('a'), mail('b'), first, mail('c'), current]))).toEqual([
    'fold:a,b,c',
    'needs-you:item-7'
  ])
  expect(cards([first, current, askNote('retry', 'e1')])).toEqual(expected)
  expect(cards([first, legacy, current])).toEqual(expected)
  expect(cards([first, legacy, current, answer, moveNote('canceled')])).toEqual(expected)
  expect(shape(slotsOf([current, answer]))).toEqual(['needs-you:item-7'])
})

it('exposes individual loaded update slots during Find and restores the fold key after closing', () => {
  const transcript = createNativeChatStreamedTranscript()
  const older = mail('previous-page')
  const first = mail('first')
  const second = mail('second')
  const latest = [first, second]
  const loaded = [older, ...latest]
  const before = transcript(slotInput(latest), latest, latest).slots
  expect(shape(before)).toEqual(['fold:first,second'])
  const searching = transcript(slotInput(loaded, { unfoldBotUpdates: true }), loaded, loaded).slots
  expect(shape(searching)).toEqual(['previous-page', 'first', 'second'])
  const after = transcript(slotInput(loaded), loaded, loaded).slots
  expect(shape(after)).toEqual(['fold:previous-page,first,second'])
  expect(nativeChatSlotKey(after[0]!)).toBe(nativeChatSlotKey(before[0]!))
})

it('keeps one update plain and folds it with the second, in the same slot', () => {
  const one = slotsOf([row('you', 'user', 'Watch it.'), mail('m1')])
  expect(shape(one)).toEqual(['you', 'm1'])
  const two = slotsOf([row('you', 'user', 'Watch it.'), mail('m1'), mail('m2', 'Harbor')])
  expect(shape(two)).toEqual(['you', 'fold:m1,m2'])
  // The fold keeps its first row's key, so the row turns into the fold in place.
  expect(nativeChatSlotKey(one[1]!)).toBe(nativeChatSlotKey(two[1]!))
})

it("ends a fold at the owner's words, the bot's answer, a Needs you card and a failure", () => {
  // The worker that sent m9, by its mailbox address; its Dispatch failed.
  const failed: OrchestrationSessionWorker = {
    dispatchId: 'd-fail',
    taskId: 't',
    runId: 'r',
    title: 'Sync job',
    agent: 'claude',
    state: 'failed',
    liveness: 'exited',
    host: 'local',
    worktreeId: null,
    address: 'term_m9',
    paneKey: null,
    chatSessionId: null,
    startedAt: 0,
    settledAt: 1
  }
  const messages = [
    mail('m1'),
    mail('m2'),
    row('you', 'user', 'Any news?'),
    mail('m3'),
    mail('m4'),
    row('answer', 'assistant', 'Two reviews landed.'),
    mail('m5'),
    mail('m6'),
    askNote('ask'),
    mail('m7'),
    mail('m8'),
    mail('m9', 'Relay', 'd-fail'),
    mail('m10')
  ]
  expect(shape(slotsOf(messages, { workers: [failed] }))).toEqual([
    'fold:m1,m2',
    'you',
    'fold:m3,m4',
    'answer',
    'fold:m5,m6',
    'needs-you:item-7',
    'fold:m7,m8',
    'm9',
    'm10'
  ])
})

it('folds updates across item rows the chat leaves out', () => {
  expect(shape(slotsOf([mail('m1'), commentNote('n1'), mail('m2')]))).toEqual(['fold:m1,m2'])
})

it("finds a fold's members by id, for jumps and the reader's place", () => {
  const slots = slotsOf([row('you', 'user', 'Hi'), mail('m1'), mail('m2'), mail('m3')])
  expect(nativeChatSlotIndexOf(slots, 'm2')).toBe(1)
  expect(nativeChatSlotIndexOf(slots, 'm3')).toBe(1)
})

it('keeps a fold open by its oldest row, and counts the rows merged into its members', () => {
  const merged = { ...mail('m2'), mergedEvents: [mail('m1b'), mail('m1a')] }
  const updates = [mail('m0'), merged]
  expect(nativeChatBotFoldKey(updates)).toBe('bot-fold:m0')
  expect(nativeChatBotFoldKey([merged])).toBe('bot-fold:m1a')
  expect(nativeChatBotFoldCount(updates)).toBe(4)
})

it('folds a long run into one slot whatever its length', () => {
  const messages = Array.from({ length: 500 }, (_, index) => mail(`m${index}`))
  const slots = slotsOf(messages)
  expect(slots).toHaveLength(1)
  expect(slots[0]?.kind === 'message' && slots[0].updates?.length).toBe(500)
})

it('leaves failed requests and timed approvals in order and treats hidden request mail as a boundary', () => {
  const hidden = mail('pointer')
  const from = hidden.from!
  hidden.from = {
    ...from,
    orchestration: {
      message: 'mail-notice',
      mailbox: 'term_b',
      dispatchId: null,
      messages: [{ messageId: 'mail-answer', from: 'term_fake', runId: 'run' }]
    }
  }
  const timed = mail('approval-anchor')
  const failed = row('request-failed', 'system', 'Not sent')
  failed.blocks = [
    {
      type: 'text',
      text: 'Not sent',
      botRequest: {
        toBotId: 'bot',
        toBotName: 'Pip',
        purpose: 'question',
        subject: 'Check it',
        refusal: 'bot_paused'
      }
    }
  ]
  expect(
    shape(
      slotsOf(
        [
          { ...mail('one'), timestamp: hidden.timestamp! - 1 },
          hidden,
          { ...mail('two'), timestamp: hidden.timestamp! + 0.5 },
          timed,
          failed,
          mail('three'),
          mail('four')
        ],
        {
          timedRows: [{ key: 'approval', at: timed.timestamp! }],
          foldedRequestMail: new Set(['mail-answer'])
        }
      )
    )
  ).toEqual(['one', 'two', 'approval-anchor', 'request-failed', 'fold:three,four'])
})

it('keeps a loaded fold key when an earlier page joins it and a worker row is merged', () => {
  const stream = createNativeChatStreamedTranscript()
  const older = mail('previous-page')
  const one = mail('one')
  const two = mail('two')
  const loaded = [one, two]
  const before = stream(slotInput(loaded), loaded, loaded).slots
  const merged = { ...two, mergedEvents: [one] }
  const paged = [older, merged]
  const after = stream(slotInput(paged), paged, paged).slots
  expect(nativeChatSlotKey(before[0]!)).toBe('one')
  expect(nativeChatSlotKey(after[0]!)).toBe('one')
  expect(nativeChatSlotIndexOf(after, 'two')).toBe(0)
  expect(shape(after)).toEqual(['fold:previous-page,two'])
})

it('separates owners and canonicalizes a verified local handoff only on its own host', () => {
  const ask = askNote('ask', 'e1')
  const other = askNote('other', 'e1')
  const origin = { botId: 'one', name: 'First', uid: ITEM.uid, number: 7, chatId: 'a' }
  const mirror = { ...origin, botId: 'two', name: 'Second', chatId: 'b' }
  const rows = [ask, { ...other, botItemNote: { ...other.botItemNote!, owner: mirror } }]
  const scope = { botId: origin.botId, hostId: 'local', views: [] }
  expect(projectBotChatDecisions(rows, scope).size).toBe(2)
  const view = {
    id: 'transfer',
    origin,
    mirror,
    kind: 'handoff' as const,
    question: { event: 1, eventId: 'e1', askedAt: 1, context: '', waiting: true, lines: [] }
  }
  expect(projectBotChatDecisions(rows, { ...scope, views: [view] }).size).toBe(1)
  expect(projectBotChatDecisions(rows, { ...scope, hostId: 'remote', views: [view] }).size).toBe(2)
})

const COPY = { uid: 'item-8', number: 8, title: 'Proofread the notes' }

const botMove = (
  id: string,
  item: typeof ITEM,
  to: 'planned' | 'working' | 'done' | 'needs_you'
): NativeChatMessage =>
  note(id, {
    noteId: id,
    by: 'bot',
    entries: [{ ...item, status: to, event: 'status', from: 'planned', to }]
  })

it('folds parallel items apart, each under its item as last told', () => {
  const slots = slotsOf([
    row('you', 'user', 'Ship both.'),
    botMove('a1', ITEM, 'working'),
    botMove('b1', COPY, 'working'),
    botMove('a2', ITEM, 'done'),
    botMove('b2', COPY, 'working')
  ])
  expect(shape(slots)).toEqual(['you', 'fold:a1,a2', 'fold:b1,b2'])
  expect(
    slots.flatMap((slot) => (slot.kind === 'message' && slot.updateItem ? [slot.updateItem] : []))
  ).toMatchObject([
    { uid: 'item-7', status: 'done' },
    { uid: 'item-8', status: 'working' }
  ])
})

it('keeps an item that needs the owner out of every fold', () => {
  expect(
    shape(
      slotsOf([
        botMove('a1', ITEM, 'working'),
        botMove('a2', ITEM, 'working'),
        askNote('ask'),
        botMove('a3', ITEM, 'working'),
        botMove('a4', ITEM, 'done')
      ])
    )
  ).toEqual(['fold:a1,a2', 'needs-you:item-7', 'fold:a3,a4'])
})

it("keeps a failed worker's last row in sight, saying it ended there", () => {
  const worker: OrchestrationSessionWorker = {
    dispatchId: 'd1',
    taskId: 't1',
    runId: 'run',
    title: 'Export',
    agent: 'codex',
    state: 'failed',
    liveness: 'exited',
    host: 'local',
    worktreeId: null,
    address: 'term_failed',
    paneKey: null,
    chatSessionId: null,
    startedAt: 0,
    settledAt: 12_000
  }
  const slots = slotsOf([mail('one'), mail('two'), mail('failed', 'Atlas', 'd1'), mail('three')], {
    workers: [worker]
  })
  expect(shape(slots)).toEqual(['fold:one,two', 'failed', 'three'])
  expect(slots.map((slot) => slot.kind === 'message' && slot.endsWorker === true)).toEqual([
    false,
    true,
    false
  ])
})
