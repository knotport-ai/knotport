import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatMessageSlot } from '../../conversation/slots/native-chat-transcript-slots'
import { nativeChatTimelineItems, withUnloadedTimeline } from './native-chat-timeline-items'

const SENDERS = {
  you: 'You',
  agent: 'Reviewer',
  other: () => null,
  imageOnly: 'Image',
  empty: 'Message'
}

const message = (id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage => ({
  id,
  role,
  timestamp: 1,
  source: 'transcript',
  blocks: text ? [{ type: 'text', text }] : []
})

const slot = (
  entry: NativeChatMessage,
  rest: Partial<NativeChatMessageSlot> = {}
): NativeChatMessageSlot => ({
  kind: 'message',
  message: entry,
  turnKey: undefined,
  activeTurnIsWorking: false,
  trailingRun: false,
  receipt: undefined,
  status: undefined,
  folded: false,
  drawsMessage: true,
  turnFolds: false,
  turnDiff: undefined,
  estimatedHeight: 80,
  ...rest
})

const read = (slots: NativeChatMessageSlot[], awaitingInput = false) =>
  nativeChatTimelineItems(slots, SENDERS, { botChat: false, awaitingInput })

describe('nativeChatTimelineItems', () => {
  it('gives prompts and replies a tick, and tool steps and folded work none', () => {
    const items = read([
      slot(message('p', 'user', 'Check the build')),
      slot(message('t', 'tool', 'ran a command')),
      slot(message('f', 'assistant', 'Looking'), { folded: true }),
      slot(message('q', 'assistant', '')),
      slot(message('h', 'assistant', 'Hidden'), { drawsMessage: false }),
      slot(message('r', 'assistant', 'The build is **green**.'))
    ])
    expect(items.map(({ id, slotIndex, senderName }) => [id, slotIndex, senderName])).toEqual([
      ['p', 0, 'You'],
      ['r', 5, 'Reviewer']
    ])
  })

  it('marks the newest reply while the chat waits for the reader', () => {
    const slots = [
      slot(message('p', 'user', 'Check')),
      slot(message('r', 'assistant', 'Ship it now?'))
    ]
    expect(read(slots, true).map(({ decision }) => decision)).toEqual([undefined, 'open'])
    expect(read(slots.slice(0, 1), true)[0]!.decision).toBeUndefined()
  })

  it('puts unloaded prompts and their replies first, without repeating what is loaded', () => {
    const loaded = read([slot(message('b', 'user', 'Second'))])
    const items = withUnloadedTimeline(
      [
        { id: 'a', text: 'First', hasImages: false, reply: 'Done' },
        { id: 'b', text: 'Second', hasImages: false, reply: 'Done too' }
      ],
      loaded,
      SENDERS
    )
    expect(items.map(({ id, rowId, slotIndex }) => [id, rowId, slotIndex])).toEqual([
      ['a', 'a', null],
      ['a:reply', 'a', null],
      ['b', 'b', 0]
    ])
    expect(withUnloadedTimeline(null, loaded, SENDERS)).toBe(loaded)
  })
})
