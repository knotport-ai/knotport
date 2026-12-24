import { expect, it } from 'vitest'
import { BotIdSchema, type MessageMentionView } from './chat-view'
import { messageWithoutBots } from './message-without-bots'

const SCOUT = BotIdSchema.parse('bot_scout')
const SCOUT_PRO = BotIdSchema.parse('bot_scout_pro')

const bot = (botId: typeof SCOUT, label: string): MessageMentionView => ({
  kind: 'bot',
  botId,
  label
})
const bodyWithout = (body: string, mentions: MessageMentionView[]) =>
  messageWithoutBots({ body, mentions, metadata: {} }, [SCOUT])?.body

it('drops every mention of the bot and its invite, and leaves the rest as typed', () => {
  expect(
    messageWithoutBots(
      {
        body: 'Hi @Scout, ask @scout again.\n@Scout Pro too',
        mentions: [bot(SCOUT, 'Scout'), bot(SCOUT_PRO, 'Scout Pro')],
        metadata: { auto_invite_permissions: { [SCOUT]: 'owner', [SCOUT_PRO]: 'members' }, note: 1 }
      },
      [SCOUT]
    )
  ).toEqual({
    body: 'Hi , ask again.\n@Scout Pro too',
    mentions: [bot(SCOUT_PRO, 'Scout Pro')],
    metadata: { auto_invite_permissions: { [SCOUT_PRO]: 'members' }, note: 1 }
  })
})

it('keeps a name another mentioned member shares, and text that only looks like the mention', () => {
  expect(bodyWithout('@Scout hi', [bot(SCOUT, 'Scout'), bot(SCOUT_PRO, 'Scout')])).toBe('@Scout hi')
  expect(bodyWithout('@Scout mail me@Scout or @Scouting', [bot(SCOUT, 'Scout')])).toBe(
    'mail me@Scout or @Scouting'
  )
})

it('has nothing to send when only the mention was typed or the bot is not mentioned', () => {
  expect(bodyWithout('@Scout ', [bot(SCOUT, 'Scout')])).toBeUndefined()
  expect(bodyWithout('Hello', [])).toBeUndefined()
})
