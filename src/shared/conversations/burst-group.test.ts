import { describe, expect, it } from 'vitest'
import { BURST_DEBOUNCE, burstDebounceMs } from './burst-debounce'
import {
  burstBreakReason,
  burstHistoryMetadata,
  burstIneligibleReason,
  projectBurstGroups,
  type BurstMessage
} from './burst-group'

const START = new Date(2026, 11, 22, 10, 0, 0).getTime()

function message(index: number, overrides: Partial<BurstMessage> = {}): BurstMessage {
  return {
    clientId: `m${index}`,
    serverId: `s${index}`,
    conversationId: 'chat',
    serverSeq: index,
    senderId: 'ann',
    senderKind: 'person',
    kind: 'text',
    body: `part ${index}`,
    createdAt: new Date(START + index * 5_000).toISOString(),
    state: 'sent',
    ...overrides
  }
}

const shape = (messages: readonly BurstMessage[]): number[] =>
  projectBurstGroups(messages).map((item) => (item.kind === 'burst' ? item.burst.parts.length : 1))

const bot = (botId: string) => ({ mentions: [{ kind: 'bot', botId }] })
const later = (index: number, ms: number) => ({
  createdAt: new Date(Date.parse(message(index).createdAt) + ms).toISOString()
})

describe('projectBurstGroups', () => {
  it('joins a run of short messages and keeps every original message', () => {
    const messages = [message(1), message(2, bot('fin')), message(3), message(4)]
    const [item] = projectBurstGroups(messages)
    if (item?.kind !== 'burst') {
      throw new Error('expected one group')
    }
    expect(item.burst).toMatchObject({
      id: 'burst:m1',
      firstSeq: 1,
      lastSeq: 4,
      botTarget: 'fin',
      text: 'part 1 part 2 part 3 part 4'
    })
    item.burst.parts.forEach((part, index) => expect(part).toBe(messages[index]))
  })

  it('never changes a message', () => {
    const messages = [message(1), message(2)].map((entry) => Object.freeze(entry))
    expect(() => projectBurstGroups(Object.freeze(messages))).not.toThrow()
  })

  it('leaves a single message as it is and returns to the same groups for the same input', () => {
    const only = message(1)
    expect(projectBurstGroups([only])).toEqual([{ kind: 'message', message: only }])
    const messages = [message(1), message(2), message(3, { body: 'a\nb' }), message(4)]
    expect(projectBurstGroups(messages)).toEqual(projectBurstGroups(messages))
  })

  it.each<[string, Partial<BurstMessage>]>([
    ['not-a-person', { senderKind: 'bot' }],
    ['not-a-person', { senderKind: 'system' }],
    ['not-text', { kind: 'bot_reply' }],
    ['failed-send', { state: 'failed' }],
    ['empty', { body: '   ' }],
    ['multi-line', { body: 'one\ntwo' }],
    ['too-long', { body: 'x'.repeat(81) }],
    ['code', { body: 'run `ls`' }],
    ['link', { body: 'see https://example.com' }],
    ['quote', { replyToMessageId: 's0' }],
    ['quote', { metadata: { quote: { messageId: 's0' } } }],
    ['forwarded', { metadata: { forwarded: { from: 'x' } } }],
    ['attachment', { metadata: { attachments: [{ kind: 'image' }] } }],
    ['attachment', { metadata: { attachments: [{ kind: 'voice' }] }, body: '' }],
    ['attachment', { localDocuments: [{ name: 'a.pdf' }] }],
    ['discussion', { metadata: { discussion_thread_id: 'd1' } }],
    ['several-bots', { mentions: [...bot('a').mentions, ...bot('b').mentions] }]
  ])('never joins a message that is %s', (reason, overrides) => {
    expect(burstIneligibleReason(message(2, overrides))).toBe(reason)
    expect(shape([message(1), message(2, overrides), message(3)])).toEqual([1, 1, 1])
  })

  it('skips a deleted message and joins what is around it', () => {
    const messages = [message(1), message(2, { deletedAt: message(2).createdAt }), message(3)]
    expect(projectBurstGroups(messages)).toMatchObject([
      { kind: 'burst', burst: { parts: [{ clientId: 'm1' }, { clientId: 'm3' }] } }
    ])
  })

  it.each<[string, Partial<BurstMessage>]>([
    ['other-sender', { senderId: 'bob' }],
    ['other-sender', { conversationId: 'other' }],
    ['other-thread', { metadata: { thread: { id: 't1' } } }],
    ['gap', later(1, 25_001)],
    ['gap', later(1, -1)],
    ['gap', { createdAt: 'not a date' }],
    ['other-bot', bot('ops')]
  ])('starts a new group for %s', (reason, overrides) => {
    const first = message(1, bot('fin'))
    expect(burstBreakReason([first], message(2, overrides))).toBe(reason)
    expect(shape([first, message(2, overrides)])).toEqual([1, 1])
  })

  it('joins at exactly 25 seconds and 80 characters', () => {
    expect(shape([message(1), message(2, { ...later(1, 25_000), body: 'x'.repeat(80) })])).toEqual([
      2
    ])
  })

  it('splits at midnight', () => {
    const before = new Date(2026, 11, 22, 23, 59, 55).toISOString()
    const after = new Date(2026, 11, 23, 0, 0, 5).toISOString()
    expect(
      burstBreakReason([message(1, { createdAt: before })], message(2, { createdAt: after }))
    ).toBe('day')
  })

  it('caps a group at ten messages and 280 characters', () => {
    expect(shape(Array.from({ length: 12 }, (_, index) => message(index + 1)))).toEqual([10, 2])
    const long = Array.from({ length: 5 }, (_, index) =>
      message(index + 1, { body: 'x'.repeat(70) })
    )
    expect(shape(long)).toEqual([4, 1])
  })

  it('keeps an unsent message whose local clock trails the last sent one', () => {
    expect(shape([message(1), message(2, { ...later(1, -800), serverSeq: null })])).toEqual([2])
  })

  it('describes a group for a history slot', () => {
    const [item] = projectBurstGroups([
      message(7, { createdAt: '2026-12-22T10:02:01.000Z' }),
      message(8, { createdAt: '2026-12-22T10:02:13.000Z' })
    ])
    expect(item?.kind === 'burst' && burstHistoryMetadata(item.burst)).toEqual({
      n: 2,
      from_seq: 7,
      span: '10:02:01–10:02:13'
    })
  })
})

describe('burstDebounceMs', () => {
  const wait = (body: string, heldMs = 0): number =>
    burstDebounceMs(message(1, { body }), { heldMs })

  it.each([
    '@Analyst what was Q3 revenue in North America?',
    '@Finance 把 Q3 北美区营收按月汇总一下。',
    'Please send me the summary.',
    'could you check the build please',
    'two\nlines',
    'x'.repeat(120),
    'look at `main`'
  ])('acts at once on %j', (body) => {
    expect(wait(body)).toBe(0)
  })

  it('acts at once on an attachment or a quote', () => {
    expect(burstDebounceMs(message(1, { metadata: { attachments: [{ kind: 'image' }] } }))).toBe(0)
    expect(burstDebounceMs(message(1, { replyToMessageId: 's0' }))).toBe(0)
  })

  it('waits by how unfinished the text looks', () => {
    expect(wait('ok.')).toBe(BURST_DEBOUNCE.completeShortMs)
    expect(wait('the third quarter numbers')).toBe(BURST_DEBOUNCE.openMs)
    expect(wait('hey')).toBe(BURST_DEBOUNCE.fragmentMs)
  })

  it('never holds past eight seconds, nor once a group is full', () => {
    expect(wait('hey', 7_000)).toBe(1_000)
    expect(wait('hey', 9_000)).toBe(0)
    const full = Array.from({ length: 10 }, (_, index) => message(index + 1))
    const [item] = projectBurstGroups(full)
    expect(item?.kind === 'burst' && burstDebounceMs(full.at(-1)!, { burst: item.burst })).toBe(0)
  })
})
