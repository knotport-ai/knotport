import { expect, it } from 'vitest'
import type { BotGroupRoomRow } from '../../../../../shared/bots/bot-group-room-order'
import type { BotGroupTurn } from '../../../../../shared/bots/bot-group-schema'
import { botGroupTimelineItems } from './bot-group-timeline-items'

const row = (id: string, rest: Partial<BotGroupRoomRow>): BotGroupRoomRow => ({
  id,
  groupId: 'group',
  sequence: 1,
  author: { kind: 'owner' },
  text: '',
  createdAt: Date.UTC(2026, 11, 8, 18),
  turns: [],
  ...rest
})

const turn = (operationId: string, botName: string, answer: string): BotGroupTurn => ({
  operationId,
  botId: botName.toLowerCase(),
  botName,
  avatar: null,
  agent: 'claude',
  sessionId: `session-${operationId}`,
  answer
})

const read = (messages: BotGroupRoomRow[]) =>
  botGroupTimelineItems({
    messages,
    viewerName: 'You',
    personName: (id) => id,
    botName: (id) => id
  })

it('gives a post and each bot reply to it their own tick in one row', () => {
  const items = read([
    row('post', {
      text: 'Status?',
      turns: [turn('one', 'Reviewer', 'All green.'), turn('two', 'Writer', '')]
    }),
    row('next', { text: 'Thanks', images: [{ path: '/chart.png', name: 'chart.png', bytes: 1 }] })
  ])
  expect(
    items.map(({ id, slotIndex, senderName, text }) => [id, slotIndex, senderName, text])
  ).toEqual([
    ['post', 0, 'You', 'Status?'],
    ['one', 0, 'Reviewer', 'All green.'],
    ['next', 1, 'You', 'Thanks']
  ])
  expect(items.at(-1)!.hasFile).toBe(true)
})

it('does not repeat a post drawn elsewhere', () => {
  const reply = row('post', {
    text: 'Status?',
    detached: true,
    turns: [turn('one', 'Reviewer', 'Later reply')]
  })
  expect(read([reply]).map(({ id }) => id)).toEqual(['one'])
})
