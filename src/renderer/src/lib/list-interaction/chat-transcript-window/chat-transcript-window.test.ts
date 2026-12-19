// @vitest-environment happy-dom
import { describe, expect, it, afterEach } from 'vitest'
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
