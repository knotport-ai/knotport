// @vitest-environment happy-dom
import { describe, expect, it, afterEach, vi } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import {
  buildConversationTranscriptSlots,
  clearKeptConversationRowSizesForTest,
  collectConversationPinnedSlotIndexes,
  CONVERSATION_VIRTUALIZE_MIN_ROWS,
  estimateConversationMessageHeight,
  findConversationModelMatches,
  MAX_KEPT_CONVERSATION_KEYS,
  MAX_KEPT_ROWS_PER_CONVERSATION,
  measureVisibleConversationRowElement,
  readKeptConversationRowSizes,
  resolveSingleImageDisplaySize,
  shouldCompensateConversationRowResize,
  writeKeptConversationRowSizes
} from './index'

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV = ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000077')

function makeMessage(seq: number, overrides: Partial<MessageView> = {}): MessageView {
  const hex = seq.toString(16).padStart(4, '0')
  return {
    clientId: ClientMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdd${hex}`),
    serverId: null,
    conversationId: CONV,
    serverSeq: seq,
    senderId: seq % 2 === 0 ? ME : PEER,
    senderKind: 'person',
    kind: 'text',
    body: `Message ${seq}`,
    createdAt: new Date(Date.UTC(2026, 11, 8, 12, seq % 60)).toISOString(),
    state: 'read',
    failureReason: null,
    ...overrides
  }
}

afterEach(() => {
  clearKeptConversationRowSizesForTest()
})

describe('chat-transcript-window slot model and height estimates', () => {
  it('builds stable date-divider, message, anchored-runs, and bottom-runs slots with O(1) lookup', () => {
    const m1 = makeMessage(1, { createdAt: '2026-12-08T10:00:00Z' })
    const m2 = makeMessage(2, { createdAt: '2026-12-09T10:00:00Z' })
    const { slots, slotIndexByMessageId } = buildConversationTranscriptSlots({
      messages: [m1, m2],
      accountId: ME,
      isSystemMessage: () => false,
      trackedAnchorKeys: new Set([m1.clientId]),
      hasBottomRuns: true
    })

    expect(slots.map((s) => s.kind)).toEqual([
      'date-divider',
      'message',
      'anchored-runs',
      'date-divider',
      'message',
      'bottom-runs'
    ])
    expect(slotIndexByMessageId.get(m1.clientId)).toBe(1)
    expect(slotIndexByMessageId.get(m2.clientId)).toBe(4)
  })

  describe('short messages sent in a row', () => {
    const at = (seq: number, second: number, overrides: Partial<MessageView> = {}): MessageView =>
      makeMessage(seq, {
        senderId: PEER,
        createdAt: new Date(Date.UTC(2026, 11, 8, 12, 0, second)).toISOString(),
        ...overrides
      })
    const build = (messages: readonly MessageView[], tracked: readonly string[] = []) =>
      buildConversationTranscriptSlots({
        messages,
        accountId: ME,
        isSystemMessage: (message) => message.senderKind === 'system',
        trackedAnchorKeys: new Set(tracked),
        hasBottomRuns: false
      })
    const partsOf = ({ slots }: ReturnType<typeof build>) =>
      slots.flatMap((slot) => (slot.kind === 'message' ? [slot.parts?.length ?? null] : []))

    it('share one slot that every one of them can be found by', () => {
      const messages = [at(1, 0), at(2, 4), at(3, 9), at(4, 14, { senderId: ME })]
      const built = build(messages)
      expect(partsOf(built)).toEqual([3, 1])
      expect(messages.map(({ clientId }) => built.slotIndexByMessageId.get(clientId))).toEqual([
        1, 1, 1, 2
      ])
    })

    it('keep the key of the first message, so its row stays mounted as more arrive', () => {
      const messages = [at(1, 0), at(2, 4), at(3, 9)]
      const keys = [1, 2, 3].map((count) => build(messages.slice(0, count)).slots.at(-1)?.key)
      expect(new Set(keys)).toEqual(new Set([`msg:${messages[0]!.clientId}`]))
    })

    it('stay apart from a long text, a Bot, a notice and a deleted message', () => {
      const built = build([
        at(1, 0),
        at(2, 2, { body: 'long '.repeat(30) }),
        at(3, 4, { senderKind: 'bot' }),
        at(4, 6),
        at(5, 8, { senderKind: 'system' }),
        at(6, 10),
        at(7, 12, { deletedAt: '2026-12-08T12:00:20Z', body: '' }),
        at(8, 14)
      ])
      expect(partsOf(built)).toEqual([1, null, null, 1, null, 1, null, 1])
    })

    it('put the progress of a Bot any of them called below the last one', () => {
      const messages = [at(1, 0), at(2, 4), at(3, 9)]
      const { slots } = build(messages, [messages[1]!.clientId])
      expect(slots.map(({ kind }) => kind)).toEqual(['date-divider', 'message', 'anchored-runs'])
      expect(slots[2]).toMatchObject({ triggerMessage: messages[1], triggerMessageIndex: 2 })
    })

    it('are estimated at the height of one bubble from three messages on', () => {
      const messages = [at(1, 0), at(2, 4), at(3, 9)]
      const height = (count: number) =>
        build(messages.slice(0, count)).slots.at(-1)!.estimatedHeight
      expect(height(2)).toBeGreaterThan(height(1))
      expect(height(3)).toBe(height(1))
    })
  })

  it('estimates larger heights for code, mermaid, quote, and image attachments', () => {
    const plain = makeMessage(1, { body: 'Short note' })
    const code = makeMessage(2, {
      body: 'Check:\n```ts\nconst x = 1\nconst y = 2\n```'
    })
    const mermaid = makeMessage(3, {
      body: 'Flow:\n```mermaid\ngraph LR\nA-->B\n```'
    })
    const withImage = makeMessage(4, {
      body: 'Pic',
      metadata: {
        attachments: [
          {
            id: 'img-1',
            kind: 'image',
            name: 'shot.png',
            mimeType: 'image/png',
            dataUrl: 'data:image/png;base64,AAAA',
            width: 640,
            height: 480
          }
        ]
      }
    })

    const hPlain = estimateConversationMessageHeight(plain, true)
    expect(estimateConversationMessageHeight(code, true)).toBeGreaterThan(hPlain)
    expect(estimateConversationMessageHeight(mermaid, true)).toBeGreaterThan(
      estimateConversationMessageHeight(code, true)
    )
    expect(estimateConversationMessageHeight(withImage, true)).toBeGreaterThan(hPlain + 200)
    expect(resolveSingleImageDisplaySize(640, 480)).toEqual({ width: 320, height: 240 })
  })

  it('estimates own and peer rows close to their rendered height', () => {
    const line = makeMessage(1, { body: 'Verified the latest build.' })
    // One 14px line: -2px margin + 4px row padding + 16px bubble padding + 20.3px text.
    expect(
      Math.abs(estimateConversationMessageHeight(line, false, false, true) - 38.3)
    ).toBeLessThanOrEqual(1)
    expect(estimateConversationMessageHeight(line, true, false, true)).toBe(57)
    expect(estimateConversationMessageHeight(line, false)).toBe(39)
    expect(estimateConversationMessageHeight(line, true)).toBe(77)
  })

  it('counts CJK characters as two columns when estimating wrapped lines', () => {
    const height = (body: string): number =>
      estimateConversationMessageHeight(makeMessage(1, { body }), false, false, true)
    const twoLines = height('first\nsecond')
    expect(height('汉'.repeat(30))).toBe(height('one line'))
    // A line this wide leaves no room beside it, so the time and receipt take one of their own.
    expect(height('汉'.repeat(37))).toBe(height('one line') + 16)
    expect(height('汉'.repeat(60))).toBe(twoLines + 16)
    expect(height('a'.repeat(60))).toBe(height('one line'))
  })

  it('passes row ownership to the slot height estimate', () => {
    const own = makeMessage(2, { body: 'Verified the latest build.' })
    const peer = makeMessage(3, { body: 'Verified the latest build.' })
    const { slots } = buildConversationTranscriptSlots({
      messages: [own, peer],
      accountId: ME,
      isSystemMessage: () => false,
      trackedAnchorKeys: new Set(),
      hasBottomRuns: false
    })
    expect(slots.slice(1).map((slot) => slot.estimatedHeight)).toEqual([57, 77])
  })

  it('keeps virtualization threshold at 150 rows', () => {
    expect(CONVERSATION_VIRTUALIZE_MIN_ROWS).toBe(150)
  })
})

describe('chat-transcript-window resize compensation and hidden 0x0 guard', () => {
  it('compensates strictly above-viewport deltas and blocks reveal-target initial measure or backward scroll', () => {
    expect(
      shouldCompensateConversationRowResize({
        item: { index: 5, end: 400 },
        scrollOffset: 600,
        writtenScrollTop: 600,
        revealIndex: -1,
        hasCachedSize: true,
        scrollDirection: 'forward'
      })
    ).toBe(true)

    // In-viewport row must never shift scroll.
    expect(
      shouldCompensateConversationRowResize({
        item: { index: 5, end: 650 },
        scrollOffset: 600,
        writtenScrollTop: 600,
        revealIndex: -1,
        hasCachedSize: true,
        scrollDirection: 'forward'
      })
    ).toBe(false)

    // Reveal target first measurement must never shift.
    expect(
      shouldCompensateConversationRowResize({
        item: { index: 5, end: 400 },
        scrollOffset: 600,
        writtenScrollTop: 600,
        revealIndex: 5,
        hasCachedSize: false,
        scrollDirection: 'forward'
      })
    ).toBe(false)

    // Backward reader scroll with already-measured row must not fight reader.
    expect(
      shouldCompensateConversationRowResize({
        item: { index: 5, end: 400 },
        scrollOffset: 600,
        writtenScrollTop: 600,
        revealIndex: -1,
        hasCachedSize: true,
        scrollDirection: 'backward'
      })
    ).toBe(false)
  })

  it('ignores 0x0 hidden element measurements and returns cached or estimated size', () => {
    const el = document.createElement('div')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub supplies only borderBoxSize read by measureVisibleConversationRowElement.
    const zeroEntry = {
      borderBoxSize: [{ inlineSize: 0, blockSize: 0 }]
    } as unknown as ResizeObserverEntry
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub supplies only indexFromElement, itemSizeCache, and options read by measureVisibleConversationRowElement.
    const fakeInstance = {
      indexFromElement: () => 2,
      itemSizeCache: new Map([['k2', 132]]),
      options: {
        useCachedMeasurements: false,
        getItemKey: () => 'k2',
        estimateSize: () => 80
      }
    } as unknown as Parameters<typeof measureVisibleConversationRowElement>[2]

    expect(measureVisibleConversationRowElement(el, zeroEntry, fakeInstance)).toBe(132)
  })
})

describe('chat-transcript-window mount measurement', () => {
  const ESTIMATE = 59
  const COUNT = 3

  function mountRow({
    index,
    height = 44,
    width = 600,
    cached,
    useCachedMeasurements = false
  }: {
    index: number
    height?: number
    width?: number
    cached?: number
    useCachedMeasurements?: boolean
  }) {
    const element = document.createElement('div')
    const readLayout = vi
      .spyOn(element, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, width, height))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub supplies only indexFromElement, itemSizeCache, and options read by measureVisibleConversationRowElement.
    const instance = {
      indexFromElement: () => index,
      itemSizeCache: new Map(cached === undefined ? [] : [[`k${index}`, cached]]),
      options: {
        count: COUNT,
        useCachedMeasurements,
        getItemKey: (i: number) => `k${i}`,
        estimateSize: () => ESTIMATE
      }
    } as unknown as Parameters<typeof measureVisibleConversationRowElement>[2]
    return {
      size: measureVisibleConversationRowElement(element, undefined, instance),
      readLayout
    }
  }

  it('measures an uncached tail row synchronously, rounded like ResizeObserver', () => {
    expect(mountRow({ index: COUNT - 1 }).size).toBe(44)
    expect(mountRow({ index: COUNT - 1, height: 44.3 }).size).toBe(44)
    expect(mountRow({ index: COUNT - 1, height: 38.84 }).size).toBe(39)
  })

  it('keeps uncached non-tail rows at their estimate without reading layout', () => {
    for (const index of [0, COUNT - 2]) {
      const { size, readLayout } = mountRow({ index })
      expect(size).toBe(ESTIMATE)
      expect(readLayout).not.toHaveBeenCalled()
    }
  })

  it('reuses a cached tail size without reading layout', () => {
    const { size, readLayout } = mountRow({ index: COUNT - 1, cached: 65 })
    expect(size).toBe(65)
    expect(readLayout).not.toHaveBeenCalled()
  })

  it('falls back to the estimate for a hidden 0x0 tail row', () => {
    expect(mountRow({ index: COUNT - 1, width: 0, height: 0 }).size).toBe(ESTIMATE)
  })

  it('never reads layout while cached measurements are forced', () => {
    const cachedRow = mountRow({ index: COUNT - 1, cached: 65, useCachedMeasurements: true })
    const uncachedRow = mountRow({ index: COUNT - 1, useCachedMeasurements: true })
    expect(cachedRow.size).toBe(65)
    expect(uncachedRow.size).toBe(ESTIMATE)
    expect(cachedRow.readLayout).not.toHaveBeenCalled()
    expect(uncachedRow.readLayout).not.toHaveBeenCalled()
  })
})

describe('chat-transcript-window kept-sizes LRU, pinned slots, and model Find', () => {
  it('bounds kept row sizes to 16 conversations and 4,000 rows per conversation', () => {
    const oversized = Array.from({ length: MAX_KEPT_ROWS_PER_CONVERSATION + 50 }, (_, index) => ({
      index,
      key: `k:${index}`,
      start: index * 40,
      end: (index + 1) * 40,
      size: 40,
      lane: 0
    }))
    writeKeptConversationRowSizes('conv-0', { width: 800, rows: oversized })
    expect(readKeptConversationRowSizes('conv-0')?.rows).toHaveLength(
      MAX_KEPT_ROWS_PER_CONVERSATION
    )

    for (let i = 1; i <= MAX_KEPT_CONVERSATION_KEYS + 3; i += 1) {
      writeKeptConversationRowSizes(`conv-${i}`, { width: 800, rows: oversized.slice(0, 2) })
    }
    expect(readKeptConversationRowSizes('conv-0')).toBeUndefined()
    expect(readKeptConversationRowSizes(`conv-${MAX_KEPT_CONVERSATION_KEYS + 3}`)).toBeDefined()
  })

  it('pins highlighted, quoted, edited, Find hysteresis band, and active-run slots', () => {
    const messages = Array.from({ length: 20 }, (_, i) => makeMessage(i + 1))
    const { slots, slotIndexByMessageId } = buildConversationTranscriptSlots({
      messages,
      accountId: ME,
      isSystemMessage: () => false,
      trackedAnchorKeys: new Set([messages[3]!.clientId]),
      hasBottomRuns: true
    })
    const pinned = collectConversationPinnedSlotIndexes({
      slots,
      slotIndexByMessageId,
      highlightedMessageId: messages[1]!.clientId,
      activeFindMessageId: messages[10]!.clientId,
      quotedMessageId: messages[15]!.clientId,
      editingMessageId: messages[18]!.clientId
    })
    expect(pinned).toContain(slotIndexByMessageId.get(messages[1]!.clientId))
    expect(pinned).toContain(slotIndexByMessageId.get(messages[10]!.clientId))
    expect(pinned).toContain(slotIndexByMessageId.get(messages[15]!.clientId))
    expect(pinned).toContain(slotIndexByMessageId.get(messages[18]!.clientId))
    expect(pinned).toContain(slots.length - 1)
  })

  it('finds exact case-insensitive matches across all loaded messages with query normalization', () => {
    const messages = [
      makeMessage(1, { body: 'First Lorem item and lorem again' }),
      makeMessage(2, { body: 'No hit here' }),
      makeMessage(3, { body: 'Third LOREM match' })
    ]
    expect(findConversationModelMatches(messages, '   ')).toEqual([])
    const matches = findConversationModelMatches(messages, 'lorem')
    expect(matches).toEqual([
      { messageId: messages[0]!.clientId, occurrence: 0 },
      { messageId: messages[0]!.clientId, occurrence: 1 },
      { messageId: messages[2]!.clientId, occurrence: 0 }
    ])
  })
})
