import { describe, expect, it, vi } from 'vitest'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { BotIdSchema, ConversationIdSchema } from '../../../shared/conversations/chat-view'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { createRuntimeBotItemsPort } from './people-bot-items-port'

const SCOPE = {
  accountId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
  conversationId: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
}
const BOT = BotIdSchema.parse('bot_alice')
const ACTOR = { kind: 'bot' as const, botId: BOT, chatId: 'chat_1' }

function fixture(records: Record<string, { ownerBotId: string; status: string }>) {
  const close = vi.fn(async (uid: string) => ({ uid, eventId: 2 }))
  const store = { get: async (uid: string) => records[uid] ?? null, close }
  const botItems = { people: { store: () => store, changed: vi.fn() } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the port reads only `botItems`.
  const runtime = { botItems } as unknown as KnotportRuntimeService
  return { port: createRuntimeBotItemsPort(() => runtime), close }
}

describe('createRuntimeBotItemsPort', () => {
  it('finds the open Item of a run again, and says when it is closed or another bot’s', async () => {
    const { port } = fixture({
      open: { ownerBotId: BOT, status: 'needs_you' },
      closed: { ownerBotId: BOT, status: 'canceled' },
      other: { ownerBotId: 'bot_bob', status: 'working' }
    })
    expect(await port.findRunItem?.('open', BOT, SCOPE)).toEqual({ uid: 'open', open: true })
    expect(await port.findRunItem?.('closed', BOT, SCOPE)).toEqual({ uid: 'closed', open: false })
    expect(await port.findRunItem?.('other', BOT, SCOPE)).toBeNull()
    expect(await port.findRunItem?.('none', BOT, SCOPE)).toBeNull()
  })

  it('takes the news of an end the run already recorded, once', async () => {
    const { port, close } = fixture({ open: { ownerBotId: BOT, status: 'working' } })
    await port.findRunItem?.('open', BOT, SCOPE)
    await port.close('open', 'done', 'Checked.', ACTOR)
    await expect(port.close('open', 'done', 'Checked.', ACTOR)).resolves.toEqual({
      uid: 'open',
      eventId: null
    })
    expect(close).toHaveBeenCalledTimes(1)
    await expect(port.close('never', 'done', 'Checked.', ACTOR)).rejects.toThrow('No such item.')
  })
})
