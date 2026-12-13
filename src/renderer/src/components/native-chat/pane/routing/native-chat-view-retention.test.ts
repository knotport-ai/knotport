import { describe, expect, it } from 'vitest'
import { chatViewRetention, RETAINED_HIDDEN_CHAT_VIEWS } from './native-chat-view-retention'

const retained = (ids: readonly string[]): string[] =>
  chatViewRetention.retainedAmong(new Set(ids)).split('\n').filter(Boolean)

describe('chatViewRetention', () => {
  it('keeps shown chats plus bounded recent hidden views mounted, however many were visited', () => {
    const ids = Array.from({ length: 50 }, (_, index) => `tab-${String(index).padStart(2, '0')}`)
    for (const id of ids) {
      chatViewRetention.show('layer-a', [id])
    }
    const expectedFromA = ids.slice(-(RETAINED_HIDDEN_CHAT_VIEWS + 1))
    expect(retained(ids)).toEqual(expectedFromA)

    chatViewRetention.show('layer-b', ['other'])
    expect(retained([...ids, 'other'])).toEqual(['other', ...expectedFromA])
    chatViewRetention.show('layer-a', [])
    expect(retained([...ids, 'other'])).toEqual([
      'other',
      ...ids.slice(-RETAINED_HIDDEN_CHAT_VIEWS)
    ])
    chatViewRetention.show('layer-b', [])
  })
})
