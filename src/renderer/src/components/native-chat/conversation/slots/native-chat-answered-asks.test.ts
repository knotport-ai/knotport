import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { BotItemNoteEntry, BotItemNoteView } from '../../../../../../shared/bots/bot-item-note'
import { englishTranslate } from '../../../../../../shared/i18n/english-translate'
import { nativeChatTimelineItems } from '../../viewport/timeline/native-chat-timeline-items'
import { nativeChatBotUpdateLine } from '../../messages/rows/native-chat-bot-update-line'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import { nativeChatSlotKey } from './native-chat-transcript-slot-selection'
import {
  buildNativeChatTranscript,
  buildNativeChatTranscriptSlots,
  type NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
import { createNativeChatStreamedTranscript } from './native-chat-transcript-streamed-slots'

let clock = 0
const row = (
  id: string,
  role: NativeChatMessage['role'],
  extra: Partial<NativeChatMessage> = {}
): NativeChatMessage => ({
  id,
  role,
  source: 'transcript',
  timestamp: (clock += 1),
  blocks: role === 'system' ? [] : [{ type: 'text', text: `Row ${id}.` }],
  ...extra
})

const mail = (id: string): NativeChatMessage =>
  row(id, 'user', {
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: `term_${id}`, terminalHandle: `term_${id}`, knotportSessionId: null },
          name: 'Quill',
          relation: 'worker'
        }
      ],
      orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId: null, messages: [] }
    }
  })

const ITEM = { uid: 'item-7', number: 7, title: 'Export default' }
const note = (
  id: string,
  by: BotItemNoteView['by'],
  entries: BotItemNoteEntry[],
  botId?: string
): NativeChatMessage =>
  row(id, 'system', {
    botItemNote: {
      noteId: id,
      by,
      entries,
      ...(botId ? { owner: { botId, name: botId } } : {})
    }
  })

const ask = (
  id: string,
  item = ITEM,
  text = 'CSV or JSON\nfor the export?',
  botId?: string
): NativeChatMessage =>
  note(
    id,
    'bot',
    [
      { ...item, status: 'working', event: 'commented', text, question: { id: `q-${id}`, text } },
      { ...item, status: 'needs_you', event: 'status', from: 'working', to: 'needs_you' }
    ],
    botId
  )
const said = (text: string): BotItemNoteEntry => ({
  ...ITEM,
  status: 'needs_you',
  event: 'commented',
  text
})
const moved = (
  to: 'working' | 'done' | 'canceled',
  cause?: 'accept' | 'dismissed'
): BotItemNoteEntry => ({
  ...ITEM,
  status: to,
  event: 'status',
  from: 'needs_you',
  to,
  ...(cause ? { cause } : {})
})

function slotInput(
  messages: NativeChatMessage[],
  extra: Partial<NativeChatTranscriptSlotsInput> = {}
): NativeChatTranscriptSlotsInput {
  return {
    messages,
    turnKeys: messages.map(({ id }) => id),
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: { active: null, completedByTurn: {} },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    workers: [],
    botAnswers: true,
    botChat: true,
    ...extra
  }
}

const slotsOf = (
  messages: NativeChatMessage[],
  extra?: Partial<NativeChatTranscriptSlotsInput>
): NativeChatTranscriptSlot[] => buildNativeChatTranscriptSlots(slotInput(messages, extra))

/** A strip as `strip:<ids>`, a card as `card:<uids>`, an answered line as `answered:<questions>`. */
function shape(slots: readonly NativeChatTranscriptSlot[]): string[] {
  return slots.flatMap((slot) => {
    if (slot.kind !== 'message' || !slot.drawsMessage) {
      return []
    }
    if (slot.updates) {
      return [`strip:${slot.updates.map(({ id }) => id).join(',')}`]
    }
    if (slot.needsYou) {
      return [`card:${slot.needsYou.map(({ uid }) => uid).join(',')}`]
    }
    const { answeredAsks } = slot.message
    return answeredAsks
      ? [`answered:${answeredAsks.map(({ question }) => question).join('|')}`]
      : [slot.message.id]
  })
}

/** What the window has proof of, by the ask's question. */
const proven = (...questionIds: string[]) => ({
  askAnswered: ({ questionId }: { questionId?: string }) => questionIds.includes(questionId ?? '')
})

describe('an ask the owner answered in full', () => {
  it('draws as one line, and folds with the updates around it', () => {
    const answered = note('answer', 'owner', [said('CSV'), moved('working')])
    const known = proven('q-a')
    expect(shape(slotsOf([ask('a'), answered], known))).toEqual([
      'answered:CSV or JSON for the export?'
    ])
    expect(shape(slotsOf([mail('m1'), ask('a'), answered, mail('m2')], known))).toEqual([
      'strip:m1,a,m2'
    ])
  })

  it('settles one ask at a time, wherever it was answered', () => {
    const other = { uid: 'item-8', number: 8, title: 'File name' }
    const rows = [mail('m1'), ask('a'), ask('b', other, 'Which file name?'), mail('m2')]
    expect(shape(slotsOf(rows, proven('q-a')))).toEqual(['strip:m1,a', 'card:item-8', 'm2'])
  })

  it('stays a card, which no update folds past, on the word of the chat alone', () => {
    const card = ['strip:m1,m2', 'card:item-7', 'strip:m3,m4']
    const around = (...after: NativeChatMessage[]) =>
      shape(slotsOf([mail('m1'), mail('m2'), ask('a'), ...after, mail('m3'), mail('m4')], proven()))
    expect(around()).toEqual(card)
    expect(around(note('partial', 'owner', [said('CSV')]))).toEqual(card)
    expect(around(note('dismissed', 'owner', [moved('canceled', 'dismissed')]))).toEqual(card)
    // Sent on: the note reads the same with the second question skipped.
    expect(around(note('sent', 'owner', [said('CSV'), moved('working')]))).toEqual(card)
    expect(around(note('done', 'owner', [moved('done', 'accept')]))).toEqual(card)
  })

  it('is a card again once the bot asks again', () => {
    const answered = note('answer', 'owner', [said('CSV'), moved('working')])
    expect(
      shape(
        slotsOf(
          [ask('a'), answered, mail('m1'), ask('b', ITEM, 'And the file name?')],
          proven('q-a')
        )
      )
    ).toEqual(['m1', 'card:item-7'])
  })

  it('outside a bot chat stays the note it is', () => {
    const answered = note('answer', 'owner', [said('CSV'), moved('working')])
    expect(
      shape(slotsOf([ask('a'), answered], { ...proven('q-a'), botChat: false, botAnswers: false }))
    ).toEqual(['a', 'answer'])
  })
})

describe('an ask to read from its item', () => {
  const SCOPE = { hostId: 'local', botId: 'home', views: [] }
  const unverified = (
    messages: NativeChatMessage[],
    extra: Partial<NativeChatTranscriptSlotsInput> = {}
  ) =>
    buildNativeChatTranscript(
      slotInput(messages, { decisionScope: SCOPE, ...proven(), ...extra })
    ).asks.unverified.map(({ ownerId, questionId, since }) => `${ownerId}/${questionId}@${since}`)

  it('is one the chat says moved on, whoever moved it, until it is known', () => {
    const rows = [ask('a'), note('sent', 'owner', [said('CSV'), moved('working')])]
    expect(unverified(rows)).toEqual(['home/q-a@sent'])
    expect(unverified([ask('a'), note('bot', 'bot', [moved('working')])])).toEqual(['home/q-a@bot'])
    expect(unverified(rows, proven('q-a'))).toEqual([])
    // A question left open is answered in words alone: news again.
    const later = note('later', 'owner', [{ ...said('Draft'), status: 'working' }])
    expect(unverified([...rows, later])).toEqual(['home/q-a@later'])
  })

  it('is not one still waiting on the owner, dismissed, or asked over', () => {
    expect(unverified([ask('a')])).toEqual([])
    expect(unverified([ask('a'), note('partial', 'owner', [said('CSV')])])).toEqual([])
    expect(
      unverified([ask('a'), note('dismissed', 'owner', [moved('working', 'dismissed')])])
    ).toEqual([])
    const answered = note('sent', 'owner', [said('CSV'), moved('working')])
    expect(unverified([ask('a'), answered, ask('b')])).toEqual([])
  })

  it('goes by its owner: another bot can use the same item id', () => {
    const rows = [
      ask('a', ITEM, 'CSV or JSON?', 'one'),
      ask('b', ITEM, 'Which file name?', 'two'),
      note('sent', 'owner', [said('CSV'), moved('working')], 'one')
    ]
    expect(unverified(rows)).toEqual(['one/q-a@sent'])
    const askAnswered = ({ ownerId, uid }: { ownerId?: string; uid: string }) =>
      ownerId === 'one' && uid === ITEM.uid
    expect(shape(slotsOf(rows, { decisionScope: SCOPE, askAnswered }))).toEqual([
      'answered:CSV or JSON?',
      'card:item-7'
    ])
  })

  it('follows a handed-over item to the bot it came from', () => {
    const view = {
      id: 'transfer',
      origin: { botId: 'origin', name: 'Origin', uid: 'item-31', number: 31, chatId: 'a' },
      mirror: { botId: 'home', name: 'Home', uid: ITEM.uid, number: 7, chatId: 'b' },
      kind: 'handoff' as const,
      question: { event: 1, eventId: 'q-a', askedAt: 1, context: '', waiting: true, lines: [] }
    }
    const decisionScope = { ...SCOPE, views: [view] }
    const rows = [ask('a'), note('sent', 'owner', [said('CSV'), moved('working')])]
    expect(
      buildNativeChatTranscript(slotInput(rows, { decisionScope, ...proven() })).asks.unverified
    ).toEqual([{ uid: 'item-31', ownerId: 'origin', questionId: 'q-a', since: 'sent' }])
  })
})

it('keeps the row and its place as an answered card joins the strip above it', () => {
  const draw = createNativeChatStreamedTranscript()
  const before = [mail('m1'), mail('m2'), ask('a'), mail('m3')]
  const first = draw(slotInput(before), before, before).slots
  expect(shape(first)).toEqual(['strip:m1,m2', 'card:item-7', 'm3'])
  const known = proven('q-a')
  const after = [...before, note('answer', 'owner', [said('CSV'), moved('working')])]
  const second = draw(slotInput(after, known), after, after).slots
  expect(shape(second)).toEqual(['strip:m1,m2,a,m3'])
  expect(nativeChatSlotKey(second[0]!)).toBe(nativeChatSlotKey(first[0]!))
  // The same line object while nothing about it changes, so its row does not draw again.
  const later = [...after, mail('m4')]
  const third = draw(slotInput(later, known), later, later).slots
  const answeredIn = (slots: readonly NativeChatTranscriptSlot[]) =>
    slots.flatMap((slot) => (slot.kind === 'message' ? (slot.updates ?? []) : []))[2]
  expect(answeredIn(third)).toBe(answeredIn(second))
})

it('is a decision in the timeline until known answered, then settled, alone or in a strip', () => {
  const answered = note('answer', 'owner', [said('CSV'), moved('working')])
  const senders = { you: 'You', agent: 'Harbor', other: () => null, imageOnly: '', empty: '' }
  const ticks = (messages: NativeChatMessage[], known = proven('q-a')) =>
    nativeChatTimelineItems(slotsOf(messages, known), senders, {
      botChat: true,
      awaitingInput: false
    })
  // Moved on without proof, as after "send anyway": still an open decision, card and tick alike.
  expect(ticks([ask('a'), answered], proven())).toMatchObject([{ decision: 'open' }])
  expect(ticks([ask('a'), answered])).toMatchObject([
    { id: 'a', text: 'CSV or JSON for the export?', decision: 'settled' }
  ])
  // The strip's other updates get none.
  expect(ticks([mail('m1'), ask('a'), answered])).toMatchObject([
    { id: 'a', slotIndex: 0, decision: 'settled', inUpdates: true }
  ])
  const [slot] = slotsOf([ask('a'), answered], proven('q-a'))
  expect(
    slot?.kind === 'message' && nativeChatBotUpdateLine(slot.message, englishTranslate)
  ).toMatchObject({ sender: null, line: 'Answered CSV or JSON for the export?' })
})
