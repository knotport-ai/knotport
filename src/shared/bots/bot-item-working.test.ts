import { describe, expect, it } from 'vitest'
import { makeTestBotItem } from './bot-item.test-fixture'
import type { BotItemEvent } from './bot-items'
import { botItemShowsWorking } from './bot-item-working'

const HANDLED = makeTestBotItem(4, { handling: { since: 0, eventId: 'e12' } })

function botEvent(id: number, kind: BotItemEvent['kind'], botId = 'bot-a'): BotItemEvent {
  return {
    id: `e${id}`,
    kind,
    actor: { kind: 'bot', botId, chatId: 'chat-home' },
    data: {},
    at: id
  }
}

const shows = (input: Partial<Parameters<typeof botItemShowsWorking>[0]>) =>
  botItemShowsWorking({ item: HANDLED, events: [], sending: false, wakes: true, ...input })

describe('whether an item shows its bot working on the owner', () => {
  it('shows while the host says the bot is on the latest comment', () => {
    expect(shows({})).toBe(true)
    expect(shows({ item: makeTestBotItem(4) })).toBe(false)
  })

  it('shows at once while a comment is on its way, before the host says so', () => {
    expect(shows({ item: makeTestBotItem(4), sending: true })).toBe(true)
  })

  it('ends on an answer the read already shows, but not on a link or an older answer', () => {
    expect(shows({ events: [botEvent(10, 'commented'), botEvent(13, 'linked')] })).toBe(true)
    expect(shows({ events: [botEvent(13, 'commented', 'bot-b')] })).toBe(true)
    expect(shows({ events: [botEvent(13, 'commented')] })).toBe(false)
    expect(shows({ events: [botEvent(13, 'status')] })).toBe(false)
    expect(shows({ events: [botEvent(14, 'edited')] })).toBe(false)
  })

  it('never shows where the comment wakes no bot', () => {
    expect(shows({ wakes: false, sending: true })).toBe(false)
    expect(shows({ item: { ...HANDLED, assignee: { kind: 'owner' } }, sending: true })).toBe(false)
    expect(shows({ item: { ...HANDLED, status: 'done' }, sending: true })).toBe(false)
  })
})
