import { expect, it } from 'vitest'
import { Virtualizer } from '@tanstack/react-virtual'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTurnStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { OrchestrationSessionWorker } from '../../../../../../shared/orchestration-session-workers'
import { buildNativeChatTranscriptSlots } from './native-chat-transcript-slots'
import { nativeChatSlotIndexOf, nativeChatSlotKey } from './native-chat-transcript-slot-selection'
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

const NO_WORKERS: OrchestrationSessionWorker[] = []
const WORKED_STATUS: NativeChatTurnStatus = { startedAt: null, thinking: false, workedSeconds: 10 }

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

function liveFoldHeadSplit(): {
  before: NativeChatTranscriptSlot[]
  after: NativeChatTranscriptSlot[]
} {
  const stream = createNativeChatStreamedTranscript()
  const you = row('you', 'user', 'Watch the release.')
  const a = mail('a')
  const b = mail('b', 'Harbor')
  const c = mail('c', 'Pip')
  const later = Array.from({ length: 10 }, (_, i) => row(`later-${i}`, 'user', 'Next.'))
  const messages = [you, a, b, c, ...later]
  const before = stream(slotInput(messages), messages, messages).slots
  const after = stream(
    slotInput(messages, { timedRows: [{ key: 'approval', at: a.timestamp! }] }),
    messages,
    messages
  ).slots
  return { before, after }
}

it('gives every slot its own virtualizer key after a live timed row splits a fold at its head', () => {
  const { before, after } = liveFoldHeadSplit()
  expect(shape(before).slice(0, 2)).toEqual(['you', 'fold:a,b,c'])
  expect(shape(after).slice(0, 3)).toEqual(['you', 'a', 'fold:b,c'])
  const keys = after.map(nativeChatSlotKey)
  expect(keys).toEqual([...new Set(keys)])
})

/** The slots as the window lays them out once each row has measured `drawn` pixels, and measured again. */
function layOut(slots: readonly NativeChatTranscriptSlot[], drawn: readonly number[]) {
  const keys = slots.map(nativeChatSlotKey)
  const writes: number[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Virtualizer only checks scrollElement identity because rect, offset, and scrollToFn callbacks are provided.
  const scroller = { scrollTop: 2600 } as unknown as Element
  const virtualizer = new Virtualizer<Element, Element>({
    count: slots.length,
    getScrollElement: () => scroller,
    estimateSize: (index) => slots[index]!.estimatedHeight,
    getItemKey: (index) => keys[index]!,
    overscan: slots.length,
    gap: 20,
    initialOffset: 2600,
    observeElementRect: (_instance, cb) => {
      cb({ width: 800, height: 600 })
      return () => {}
    },
    observeElementOffset: (_instance, cb) => {
      cb(2600, false)
      return () => {}
    },
    scrollToFn: (offset, { adjustments = 0 }) => writes.push(offset + adjustments)
  })
  virtualizer._didMount()
  virtualizer._willUpdate()
  drawn.forEach((height, index) => virtualizer.resizeItem(index, height))
  const items = virtualizer.getVirtualItems()
  const blankBelow = items
    .slice(1)
    .map((item, i) => item.start - (items[i]!.start + drawn[i]!) - 20)
  const firstWrite = writes.length
  for (let tick = 0; tick < 3; tick++) {
    drawn.forEach((height, index) => virtualizer.resizeItem(index, height))
  }
  return {
    starts: items.map((item) => item.start),
    reserved: items.map((item) => item.size),
    blankBelow: Math.max(...blankBelow),
    tickWrites: writes.slice(firstWrite)
  }
}

it('reserves each row its own drawn height and never re-adjusts scroll for settled rows', () => {
  const { after } = liveFoldHeadSplit()
  const drawn = after.map((slot) =>
    slot.kind === 'message' && slot.updates
      ? 188
      : slot.kind === 'message' && slot.message.id === 'a'
        ? 28
        : 300
  )
  expect(layOut(after, drawn)).toMatchObject({ reserved: drawn, blankBelow: 0, tickWrites: [] })
})

it('keeps the rows below where they are measured as a turn first drawn folded opens and folds', () => {
  const stream = createNativeChatStreamedTranscript()
  const you = row('you', 'user', 'Watch the release.')
  const updates = [mail('b'), mail('c')]
  const reply = row('reply', 'assistant', 'It is out.')
  const later = Array.from({ length: 10 }, (_, i) => row(`later-${i}`, 'user', 'Next.'))
  const messages = [you, ...updates, reply, ...later]
  const draw = (expandedTurnKeys: ReadonlySet<string>) => {
    const { slots } = stream(
      {
        ...slotInput(messages),
        turnKeys: messages.map(({ id }) => (id.startsWith('later') ? id : 'you')),
        turnStatuses: { active: null, completedByTurn: { you: WORKED_STATUS } },
        // A subagent no roster names, whose first row came before the updates.
        subagentHeads: [
          {
            agentId: 'scout',
            entry: { id: 'scout', label: 'Scout', state: 'completed' },
            first: {
              message: row('scouted', 'assistant', 'Found it.', {
                timestamp: you.timestamp! + 0.5
              }),
              turnKey: 'you'
            }
          }
        ],
        expandedTurnKeys
      },
      messages,
      messages
    )
    const drawn = slots.map((slot) => (slot.kind === 'subagent' ? 28 : slot.updates ? 24 : 300))
    const { starts, ...rest } = layOut(slots, drawn)
    expect(rest).toEqual({ reserved: drawn, blankBelow: 0, tickWrites: [] })
    // The row the reader holds on to, found by its key, and what is above it.
    const at = nativeChatSlotIndexOf(slots, 'later-3')
    const above = drawn.slice(0, at).reduce((sum, height) => sum + height + 20, 0)
    expect(starts[at]).toBe(above)
    return { shape: shape(slots).slice(0, 4), above }
  }
  const folded = draw(new Set())
  expect(folded.shape.slice(0, 3)).toEqual(['you', 'fold:subagent-head:scout,b,c', 'reply'])
  const opened = draw(new Set(['you']))
  // The head, whose row `shape` leaves out, stands apart from the two updates after it.
  expect(opened.shape.slice(0, 3)).toEqual(['you', 'fold:b,c', 'reply'])
  expect(opened.above - folded.above).toBe(28 + 20)
  expect(draw(new Set())).toEqual(folded)
})

it("keeps each update's own key where a turn bar or a person's words split one worker's rows", () => {
  const messages = [mail('x', 'Quill', 'd-1'), mail('h', 'Quill', 'd-1')]
  const you = row('you', 'user', 'Hi.')
  const barSlots = buildNativeChatTranscriptSlots({
    ...slotInput([you, ...messages]),
    turnKeys: ['you', 'T', 'T'],
    turnStatuses: {
      active: null,
      completedByTurn: { T: { ...WORKED_STATUS, verdict: 'failure' } }
    },
    // A turn that folds its steps draws both under its bar, as one.
    expandedTurnKeys: new Set(['T'])
  })
  expect(barSlots.map(nativeChatSlotKey)).toEqual(['you', 'x', 'h'])
  const splitSlots = buildNativeChatTranscriptSlots(slotInput([messages[0]!, you, messages[1]!]))
  expect(splitSlots.map(nativeChatSlotKey)).toEqual(['x', 'you', 'h'])
})

it('names the folds one took in, and gives each its key back when they come apart', () => {
  const stream = createNativeChatStreamedTranscript()
  const above = [mail('a1'), mail('a2')]
  const ask = row('ask', 'user', 'Ship on Tuesday?')
  const below = [mail('b1'), mail('b2')]
  const draw = (between: readonly NativeChatMessage[]) => {
    const messages = [...above, ...between, ...below]
    return stream(slotInput(messages), messages, messages).slots.map((slot) => ({
      key: nativeChatSlotKey(slot),
      merged: slot.kind === 'message' ? slot.mergedFoldKeys : undefined
    }))
  }
  expect(draw([ask])).toEqual([{ key: 'a1' }, { key: 'ask' }, { key: 'b1' }])
  // The question between them is answered and gone: one fold, which recalls the other.
  expect(draw([])).toEqual([{ key: 'a1', merged: ['b1'] }])
  expect(draw([])).toEqual([{ key: 'a1', merged: ['b1'] }])
  expect(draw([ask])).toEqual([{ key: 'a1' }, { key: 'ask' }, { key: 'b1' }])
})

it('starts each chat from its own folds', () => {
  const stream = createNativeChatStreamedTranscript()
  const shared = [mail('m1'), mail('m2')]
  const older = mail('m0')
  const draw = (transcriptKey: string, messages: NativeChatMessage[]) =>
    stream({ ...slotInput(messages), transcriptKey }, messages, messages).slots.map(
      nativeChatSlotKey
    )
  expect(draw('one', shared)).toEqual(['m1'])
  // Another chat with the same rows and one more above: no key of the first chat's carries over.
  expect(draw('two', [older, ...shared])).toEqual(['m0'])
  expect(draw('one', [older, ...shared])).toEqual(['m1'])
})

it('fuzz: live ticks never produce duplicate slot keys', () => {
  let seed = 7
  const rand = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) >>> 16) % n
  const bad: string[] = []
  for (let trial = 0; trial < 300; trial++) {
    const stream = createNativeChatStreamedTranscript()
    const messages: NativeChatMessage[] = []
    for (let i = 0; i < 12; i++) {
      const k = rand(5)
      messages.push(
        k === 0
          ? row(`u${trial}-${i}`, 'user', 'Hi.')
          : k === 1
            ? row(`r${trial}-${i}`, 'assistant', 'Ok.')
            : mail(`m${trial}-${i}`, ['Quill', 'Pip', 'Harbor'][rand(3)])
      )
    }
    for (let tick = 0; tick < 8; tick++) {
      const anchors = messages.filter(() => rand(4) === 0)
      const turnStatuses = {
        active: null,
        completedByTurn: Object.fromEntries(
          messages.filter(() => rand(5) === 0).map((m) => [m.id, WORKED_STATUS])
        )
      }
      const input = {
        ...slotInput(messages, {
          timedRows: anchors.map((m, i) => ({ key: `t${i}`, at: m.timestamp! }))
        }),
        turnStatuses
      }
      const keys = stream(input, messages, messages).slots.map(nativeChatSlotKey)
      if (new Set(keys).size !== keys.length) {
        bad.push(`${trial}/${tick}`)
      }
    }
  }
  expect(bad).toEqual([])
})
