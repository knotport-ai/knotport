import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { BotItemNoteView } from '../../../../../../shared/bots/bot-item-note'
import type { OrchestrationSessionWorker } from '../../../../../../shared/orchestration-session-workers'
import { EVENT_ONLY_SCHEDULE } from '../../../../../../shared/automation-event-triggers'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import { nativeChatSlotIndexOf, nativeChatSlotKey } from './native-chat-transcript-slot-selection'
import {
  buildNativeChatTranscriptSlots,
  type NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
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
  blocks: text ? [{ type: 'text', text }] : [],
  ...extra
})

const mail = (
  id: string,
  dispatchId: string | null = null,
  address = `term_${id}`
): NativeChatMessage =>
  row(id, 'user', `Report ${id}.`, {
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address, terminalHandle: address, knotportSessionId: null },
          name: 'Quill',
          relation: 'worker'
        }
      ],
      orchestration: { message: 'mail-notice', mailbox: 'term_b', dispatchId, messages: [] }
    }
  })

/** The worker behind every `reportOf`. */
const QUILL: OrchestrationSessionWorker = {
  dispatchId: 'd-quill',
  taskId: 't1',
  runId: 'run',
  title: 'Export',
  agent: 'claude',
  state: 'completed',
  liveness: 'exited',
  host: 'local',
  worktreeId: null,
  address: 'term_quill',
  paneKey: null,
  chatSessionId: null,
  startedAt: 0,
  settledAt: 12_000
}
const reportOf = (id: string): NativeChatMessage => mail(id, QUILL.dispatchId, 'term_quill')

/** Mail a person sent through their own agent. */
const personMail = (id: string): NativeChatMessage => {
  const message = mail(id)
  const from = message.from!
  return {
    ...message,
    from: {
      ...from,
      senders: [{ ...from.senders[0]!, name: 'Maren', person: { accountId: 'acct-maren' } }]
    }
  }
}

/** Mail a request card in the chat already shows. */
const answerMail = (
  id: string,
  dispatchId: string | null = null,
  address?: string
): NativeChatMessage => {
  const message = mail(id, dispatchId, address)
  const from = message.from!
  return {
    ...message,
    from: {
      ...from,
      orchestration: {
        message: 'mail-notice',
        mailbox: 'term_b',
        dispatchId,
        messages: [{ messageId: `mail-${id}`, from: `term_${id}`, runId: 'run' }]
      }
    }
  }
}

const ITEM = { uid: 'item-7', number: 7, title: 'Export default' }
const note = (id: string, by: BotItemNoteView['by'], to: 'working' | 'done'): NativeChatMessage =>
  row(id, 'system', '', {
    botItemNote: {
      noteId: id,
      by,
      entries: [{ ...ITEM, uid: `item-${id}`, status: to, event: 'status', from: 'planned', to }]
    }
  })

const automation = {
  id: 'nightly',
  name: 'Nightly check',
  enabled: true,
  nextRunAt: 0,
  updatedAt: 0,
  workspaceId: null,
  ...EVENT_ONLY_SCHEDULE
}
const run = (id: string): NativeChatMessage =>
  row(id, 'user', 'Check the nightly build.', {
    automationRun: { runId: id, automation, trigger: 'scheduled', instructionsLength: 0 }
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
    ...extra
  }
}

const slotsOf = (
  messages: NativeChatMessage[],
  extra?: Partial<NativeChatTranscriptSlotsInput>
): NativeChatTranscriptSlot[] => buildNativeChatTranscriptSlots(slotInput(messages, extra))

function shape(slots: readonly NativeChatTranscriptSlot[]): string[] {
  return slots.flatMap((slot) => {
    if (slot.kind !== 'message' || !slot.drawsMessage) {
      return []
    }
    const members = slot.updates ?? slot.itemNotes
    return members && members.length > 1
      ? [`${slot.updates ? 'strip' : 'notes'}:${members.map(({ id }) => id).join(',')}`]
      : [slot.message.id]
  })
}

const WORKED = { startedAt: 0, thinking: false, workedSeconds: 9 }

describe('updates in a chat that is no bot home', () => {
  it('folds two or more of any kind in the order they came, and leaves a lone one alone', () => {
    const messages = [
      row('you', 'user', 'Keep it moving.'),
      mail('m1'),
      note('n1', 'bot', 'working'),
      run('r1'),
      mail('m2'),
      row('reply', 'assistant', 'Two reviews landed.'),
      mail('m3')
    ]
    expect(shape(slotsOf(messages))).toEqual(['you', 'strip:m1,n1,r1,m2', 'reply', 'm3'])
  })

  it("keeps a turn's bar and ends the strip there", () => {
    const messages = [mail('m1'), mail('m2'), mail('m3'), row('step', 'assistant', 'Merged m3.')]
    const slots = slotsOf(messages, {
      turnKeys: ['m1', 'm2', 'm3', 'm3'],
      turnStatuses: { active: null, completedByTurn: { m3: WORKED } }
    })
    expect(shape(slots)).toEqual(['strip:m1,m2', 'm3', 'step'])
    expect(slots.filter((slot) => slot.kind === 'message' && slot.status)).toHaveLength(1)
  })

  it('stops at approvals, pull requests, file changes and what a person changed', () => {
    const approval = row('ok', 'assistant', '')
    const messages = [
      mail('m1'),
      mail('m2'),
      approval,
      mail('m3'),
      note('mine', 'owner', 'done'),
      mail('m4'),
      mail('m5'),
      mail('m6')
    ]
    const slots = slotsOf(messages, {
      receipts: new Map([
        [
          'ok',
          {
            kind: 'approval',
            title: 'Run the build',
            detail: null,
            options: [],
            resolution: {
              state: 'pending',
              selectedOptionId: null,
              resolvedBy: null,
              resolvedAt: null
            }
          }
        ]
      ]),
      openedPullRequests: new Map([
        [
          'm5',
          [
            {
              provider: 'github',
              url: 'https://code.example.test/team/notes/pull/9',
              slug: { owner: 'team', repo: 'notes' },
              number: 9
            }
          ]
        ]
      ])
    })
    expect(shape(slots)).toEqual(['strip:m1,m2', 'ok', 'm3', 'mine', 'm4', 'm5', 'm6'])
  })

  it("keeps a run of the owner's changes in its own rows, a few to a slot", () => {
    const mine = Array.from({ length: 10 }, (_, index) => note(`o${index}`, 'owner', 'done'))
    const slots = slotsOf([mail('m1'), mail('m2'), ...mine, mail('m3')])
    expect(shape(slots)).toEqual([
      'strip:m1,m2',
      'notes:o0,o1,o2,o3,o4,o5,o6,o7',
      'notes:o8,o9',
      'm3'
    ])
  })

  it('folds on past mail its request card shows, and draws that mail where nothing folds', () => {
    const foldedRequestMail = new Set(['mail-seen'])
    expect(
      shape(slotsOf([mail('m1'), answerMail('seen'), mail('m2')], { foldedRequestMail }))
    ).toEqual(['strip:m1,m2'])
    const reply = row('reply', 'assistant', 'Noted.')
    expect(shape(slotsOf([answerMail('seen'), mail('m1'), reply], { foldedRequestMail }))).toEqual([
      'seen',
      'm1',
      'reply'
    ])
  })

  it('says how long no worker ran, on a lone row or in a strip', () => {
    for (const messages of [[reportOf('m1')], [mail('m0'), reportOf('m1')]]) {
      const [slot] = slotsOf(messages, { workers: [QUILL] })
      expect(slot).toMatchObject({ kind: 'message' })
      expect(slot).not.toHaveProperty('endsWorker')
      expect(slot).not.toHaveProperty('workerEndIds')
    }
  })

  it('shows Find each update, and only updates: the work behind a bar stays there', () => {
    const messages = [
      mail('m1'),
      mail('m2'),
      row('you', 'user', 'And the notes?'),
      row('step', 'assistant', '', {
        blocks: [{ type: 'tool-call', name: 'Read', input: { file_path: 'notes/plan.md' } }]
      }),
      row('reply', 'assistant', 'All set.')
    ]
    const input = {
      turnKeys: ['m1', 'm2', 'you', 'you', 'you'],
      turnStatuses: { active: null, completedByTurn: { you: WORKED } }
    }
    expect(shape(slotsOf(messages, input))).toEqual(['strip:m1,m2', 'you', 'reply'])
    expect(shape(slotsOf(messages, { ...input, unfoldBotUpdates: true }))).toEqual([
      'm1',
      'm2',
      'you',
      'reply'
    ])
  })

  it('finds a folded update by its id, for a jump and for the place a reader was at', () => {
    const slots = slotsOf([row('you', 'user', 'Hi.'), mail('m1'), mail('m2'), mail('m3')])
    expect(shape(slots)).toEqual(['you', 'strip:m1,m2,m3'])
    for (const id of ['m1', 'm2', 'm3']) {
      expect(nativeChatSlotIndexOf(slots, id)).toBe(1)
    }
  })
})

describe.each([true, false])("one worker's updates (bot home: %s)", (botChat) => {
  const home = { botChat, botAnswers: botChat, workers: [QUILL] }

  it('count one by one, each found by its own id', () => {
    const slots = slotsOf([row('you', 'user', 'Hi.'), reportOf('m1'), reportOf('m2')], home)
    expect(shape(slots)).toEqual(['you', 'strip:m1,m2'])
    expect(nativeChatSlotIndexOf(slots, 'm1')).toBe(1)
    expect(nativeChatSlotIndexOf(slots, 'm2')).toBe(1)
    const strip = slots[1]!
    expect(
      strip.kind === 'message' && strip.updates?.map(({ mergedEvents }) => mergedEvents)
    ).toEqual([undefined, undefined])
  })

  it('stay on their own side of a scheduled approval', () => {
    const approval = reportOf('m3')
    const messages = [reportOf('m1'), reportOf('m2'), approval, reportOf('m4'), reportOf('m5')]
    // The approval draws after the row it was asked at, which is timed before what follows.
    approval.timestamp = messages[1]!.timestamp! + 0.5
    expect(
      shape(
        slotsOf(messages, { ...home, timedRows: [{ key: 'approval', at: approval.timestamp }] })
      )
    ).toEqual(['strip:m1,m2', 'm3', 'strip:m4,m5'])
  })

  it('fold on past the mail a request card shows, which none of them takes in', () => {
    const seen = answerMail('seen', QUILL.dispatchId, 'term_quill')
    const foldedRequestMail = new Set(['mail-seen'])
    const messages = [reportOf('m1'), seen, reportOf('m2')]
    const slots = slotsOf(messages, { ...home, foldedRequestMail })
    expect(shape(slots)).toEqual(['strip:m1,m2'])
    expect(nativeChatSlotIndexOf(slots, 'm1')).toBe(0)
  })

  it('show Find a row each', () => {
    const messages = [reportOf('m1'), reportOf('m2'), reportOf('m3')]
    expect(shape(slotsOf(messages, { ...home, unfoldBotUpdates: true }))).toEqual([
      'm1',
      'm2',
      'm3'
    ])
  })

  it('never fold with what a person sent through their agent', () => {
    const messages = [reportOf('m1'), reportOf('m2'), personMail('maren'), reportOf('m3')]
    expect(shape(slotsOf(messages, home))).toEqual(['strip:m1,m2', 'maren', 'm3'])
    expect(shape(slotsOf([personMail('p1'), personMail('p2')], home))).toEqual(['p1', 'p2'])
  })
})

describe('an item handed over from another bot', () => {
  const asked = (id: string): NativeChatMessage =>
    row(id, 'system', '', {
      botItemNote: {
        noteId: id,
        by: 'bot',
        entries: [
          {
            ...ITEM,
            uid: 'item-here',
            status: 'working',
            event: 'commented',
            text: 'Ship on Tuesday?',
            question: { id: 'e4', text: 'Ship on Tuesday?' }
          },
          {
            ...ITEM,
            uid: 'item-here',
            status: 'needs_you',
            event: 'status',
            from: 'working',
            to: 'needs_you'
          }
        ]
      }
    })
  const origin = { botId: 'one', name: 'First', uid: 'item-there', number: 3, chatId: 'a' }
  const mirror = { botId: 'two', name: 'Second', uid: 'item-here', number: 7, chatId: 'b' }
  const decisionScope = {
    botId: 'two',
    hostId: 'local' as const,
    views: [
      {
        id: 'transfer',
        origin,
        mirror,
        kind: 'handoff' as const,
        question: { event: 4, eventId: 'e4', askedAt: 1, context: '', waiting: false, lines: [] }
      }
    ]
  }
  const home = { botChat: true, botAnswers: true, decisionScope, askAnswered: () => true }
  const messages = [mail('m1'), asked('ask'), mail('m2')]

  it.each(['item-there', 'item-here'])('comes out of the strip for a link to %s', (uid) => {
    expect(shape(slotsOf(messages, home))).toEqual(['strip:m1,ask,m2'])
    const revealed = slotsOf(messages, { ...home, revealedBotItemUid: uid })
    expect(shape(revealed)).toEqual(['m1', 'ask', 'm2'])
    const row = revealed[1]!
    expect(row.kind === 'message' && row.message.answeredAsks?.[0]?.uid).toBe('item-there')
  })
})

describe('a strip keeps its row', () => {
  it('takes in an update whose silent turn just ended, while its bar still fades', () => {
    const messages = [
      mail('m1'),
      mail('m2'),
      row('step', 'assistant', '', {
        blocks: [{ type: 'tool-call', name: 'Read', input: { file_path: 'notes/plan.md' } }]
      })
    ]
    const drawn = (extra: Partial<NativeChatTranscriptSlotsInput>) =>
      slotsOf(messages, {
        botChat: true,
        botAnswers: true,
        turnKeys: ['m1', 'm2', 'm2'],
        turnStatuses: { active: null, completedByTurn: { m2: WORKED } },
        ...extra
      })
    const [fading] = drawn({ leavingTurnKeys: new Set(['m2']) })
    expect(fading).toMatchObject({ leaving: 'bar', status: WORKED, drawsMessage: true })
    expect(shape([fading!])).toEqual(['strip:m1,m2'])
    const settled = drawn({})
    expect(shape(settled)).toEqual(['strip:m1,m2'])
    expect(settled[0]).toMatchObject({ leaving: undefined, status: undefined })
    expect(nativeChatSlotKey(settled[0]!)).toBe(nativeChatSlotKey(fading!))
  })

  it('takes the room of the lone line it was', () => {
    const [lone] = slotsOf([mail('m1')])
    const [strip] = slotsOf([mail('m1'), mail('m2')])
    expect(strip!.estimatedHeight).toBe(lone!.estimatedHeight)
  })

  it.each([true, false])(
    'as a second update joins, a page loads above and Find closes (bot home: %s)',
    (botChat) => {
      const draw = createNativeChatStreamedTranscript()
      const extra = { botChat, botAnswers: botChat }
      const keysOf = (messages: NativeChatMessage[], unfoldBotUpdates = false) => {
        const { slots } = draw(
          slotInput(messages, { ...extra, unfoldBotUpdates }),
          messages,
          messages
        )
        return { shape: shape(slots), key: nativeChatSlotKey(slots.at(-1)!) }
      }
      const older = mail('older')
      const first = mail('m1')
      const second = mail('m2')
      expect(keysOf([first])).toEqual({ shape: ['m1'], key: 'm1' })
      expect(keysOf([first, second])).toEqual({ shape: ['strip:m1,m2'], key: 'm1' })
      expect(keysOf([older, first, second])).toEqual({ shape: ['strip:older,m1,m2'], key: 'm1' })
      expect(keysOf([older, first, second], true).shape).toEqual(['older', 'm1', 'm2'])
      expect(keysOf([older, first, second])).toEqual({ shape: ['strip:older,m1,m2'], key: 'm1' })
    }
  )
})
