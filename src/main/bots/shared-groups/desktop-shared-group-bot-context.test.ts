import { describe, expect, it, vi } from 'vitest'
import { ClientMessageIdSchema } from '../../../shared/conversations/chat-view'
import { AVA, BEN, CONV_ID } from '../../people/chat/chat-store-test-fixtures'
import { historyMessageText } from './conversation-history-text'
import { readDesktopConversationContext } from './desktop-shared-group-bot-context'
import { makeDirectChat, messageIdAt, type ChatLine } from './people-direct-chat.test-fixture'
import { TriggerMessageUnavailableError } from './trigger-history-page'

const VOICE = {
  id: 'v1',
  kind: 'voice',
  mimeType: 'audio/webm',
  dataUrl: 'data:audio/webm;base64,AAAA',
  durationMs: 1_000,
  waveform: [],
  transcript: 'private transcript'
}
const IMAGE = {
  id: 'i1',
  kind: 'image',
  name: 'private-name.png',
  mimeType: 'image/png',
  dataUrl: 'data:image/png;base64,AAAA'
}
const DOCUMENT = {
  kind: 'document',
  fileId: '0193a5e0-7c4b-4000-8a10-112233445566',
  revisionId: '0193a5e0-7c4b-4000-8a10-112233445567',
  name: 'payroll.pdf'
}

const readAt = (
  chat: ReturnType<typeof makeDirectChat>['chat'],
  sequence: number,
  frozen: number | undefined = sequence
) =>
  readDesktopConversationContext({
    chat,
    conversationId: CONV_ID,
    triggerMessageId: messageIdAt(sequence),
    triggerSequence: frozen
  })

const longChat: ChatLine[] = Array.from({ length: 260 }, (_, index) => [
  index + 1,
  BEN,
  `message ${index + 1}`
])

describe('history anchored to the trigger', () => {
  it('leaves out a message sent in the same second after the trigger, and unsent drafts', async () => {
    const { chat, store } = makeDirectChat([
      [141, AVA, 'Budget is 5k'],
      [142, AVA, '@Research Bot summarize'],
      [143, BEN, 'later message']
    ])
    store.enqueueOutboxMessage({
      conversationId: CONV_ID,
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-ffffffffffff'),
      body: 'unsent draft',
      createdAt: '2026-12-22T09:59:59.000Z'
    })

    const context = await readAt(chat, 142)

    expect(context.triggerText).toBe('@Research Bot summarize')
    expect(context.recentMessages.map(({ sequence }) => sequence)).toEqual([141, 142])
  })

  it.each([
    ['its frozen sequence', 30],
    ['its ID alone', undefined]
  ])('finds a trigger far behind the newest page by %s', async (_, frozen) => {
    const { chat } = makeDirectChat(longChat)

    const context = await readDesktopConversationContext({
      chat,
      conversationId: CONV_ID,
      triggerMessageId: messageIdAt(30),
      triggerSequence: frozen
    })

    expect(context.triggerText).toBe('message 30')
    expect(context.recentMessages.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 20 }, (_unused, index) => index + 11)
    )
  })

  it('keeps to the thread of the trigger', async () => {
    const thread = { thread: { id: 'thread-1', anchor_message_id: messageIdAt(1) } }
    const { chat } = makeDirectChat([
      [1, BEN, 'anchor'],
      [2, BEN, 'main chat'],
      [3, BEN, 'in thread', thread],
      [4, AVA, 'trigger', thread],
      [5, BEN, 'later in thread', thread]
    ])

    const context = await readAt(chat, 4)

    expect(context.recentMessages.map(({ body }) => body)).toEqual([
      'anchor',
      'in thread',
      'trigger'
    ])
  })

  it('syncs once for a trigger that has not arrived yet', async () => {
    const { chat, add } = makeDirectChat([[1, BEN, 'hi']])
    const syncNow = vi.spyOn(chat, 'syncNow').mockImplementation(async () => {
      add([[2, AVA, '@Research Bot hello']])
    })

    expect((await readAt(chat, 2)).triggerText).toBe('@Research Bot hello')
    expect(syncNow).toHaveBeenCalledTimes(1)
  })

  it('refuses a trigger that is gone instead of answering an empty message', async () => {
    const { chat } = makeDirectChat([
      [1, BEN, 'before'],
      [3, BEN, 'after']
    ])

    await expect(readAt(chat, 2)).rejects.toThrow(TriggerMessageUnavailableError)
  })
})

describe('attachments in history', () => {
  it('names what was attached by kind and count, and nothing more', async () => {
    const { chat } = makeDirectChat([
      [1, BEN, '', { attachments: [VOICE] }],
      [2, BEN, '', { attachments: [IMAGE] }],
      [3, BEN, '', { attachments: [IMAGE, IMAGE] }],
      [4, BEN, '', { attachments: [DOCUMENT] }],
      [5, BEN, 'Look at this', { attachments: [IMAGE, DOCUMENT] }],
      [6, AVA, '@Research Bot what did Ben send?']
    ])

    const { recentMessages } = await readAt(chat, 6)

    expect(recentMessages.map(({ body }) => body)).toEqual([
      '[voice message]',
      '[1 image]',
      '[2 images]',
      '[1 file]',
      'Look at this [1 image] [1 file]',
      '@Research Bot what did Ben send?'
    ])
    expect(JSON.stringify(recentMessages)).not.toMatch(/private|payroll|base64/)
  })

  it('leaves a message without readable attachments as written', () => {
    expect(historyMessageText({ body: 'plain  ' })).toBe('plain  ')
    expect(historyMessageText({ body: '', metadata: { attachments: 'gone' } })).toBe('')
  })

  it('leaves out a deleted message and what it held', async () => {
    const { chat } = makeDirectChat([
      [1, BEN, '', { attachments: [IMAGE] }],
      [2, AVA, 'trigger']
    ])
    const readHistory = chat.history.bind(chat)
    vi.spyOn(chat, 'history').mockImplementation(async (...args) => {
      const page = await readHistory(...args)
      if (page.ok) {
        page.value.messages[0]!.deletedAt = '2026-12-22T10:01:00.000Z'
      }
      return page
    })

    const { recentMessages } = await readAt(chat, 2)

    expect(recentMessages.map(({ body }) => body)).toEqual(['trigger'])
  })
})

describe('short messages sent in a row', () => {
  const quick: ChatLine[] = [
    [1, BEN, 'How is it going?'],
    [2, AVA, 'hey'],
    [3, AVA, '@Research Bot'],
    [4, AVA, 'the Q3 numbers'],
    [5, AVA, 'by region']
  ]

  it('reads the whole request in one turn without changing the trigger', async () => {
    const { chat } = makeDirectChat(quick, { secondsApart: 4 })

    const context = await readDesktopConversationContext({
      chat,
      conversationId: CONV_ID,
      triggerMessageId: messageIdAt(3),
      triggerSequence: 3,
      throughSequence: 5
    })

    expect(context.triggerText).toBe('@Research Bot')
    expect(context.triggerBurst).toEqual({
      text: 'hey @Research Bot the Q3 numbers by region',
      count: 4,
      span: '10:00:08–10:00:20'
    })
    expect(context.recentMessages).toMatchObject([
      { sequence: 1, body: 'How is it going?' },
      {
        sequence: 5,
        senderId: AVA,
        body: 'hey @Research Bot the Q3 numbers by region',
        createdAt: '2026-12-22T10:00:08.000Z',
        burst: { n: 4, from_seq: 2, span: '10:00:08–10:00:20' }
      }
    ])
  })

  it('stops at the trigger when nothing after it belongs to the request', async () => {
    const { chat } = makeDirectChat(quick, { secondsApart: 4 })
    expect((await readAt(chat, 3)).triggerBurst?.text).toBe('hey @Research Bot')
  })

  it('still fills a history when every turn is a run of messages', async () => {
    const lines: ChatLine[] = Array.from({ length: 80 }, (_, index) => [
      index + 1,
      Math.floor(index / 5) % 2 === 0 ? AVA : BEN,
      `line ${index + 1}`
    ])
    const { chat } = makeDirectChat(lines, { secondsApart: 2 })

    const { recentMessages } = await readAt(chat, 80)

    expect(recentMessages.length).toBeGreaterThanOrEqual(8)
    expect(recentMessages.at(-1)).toMatchObject({ sequence: 80, burst: { n: 5, from_seq: 76 } })
  })
})
