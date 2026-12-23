import { expect, it } from 'vitest'
import { AccountIdSchema } from './people'
import { BotIdSchema, ConversationIdSchema } from './chat-view'
import {
  readSharedChatTurnContext,
  SharedChatContextMismatchError
} from './shared-chat-context-contract'

const identity = {
  conversation_id: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499'),
  bot_id: BotIdSchema.parse('bot_research'),
  requester_account_id: AccountIdSchema.parse('acct_22222222222222222222222222222222'),
  is_owner_request: false
}
const contract = {
  version: 1,
  conversation_id: identity.conversation_id,
  bot_id: identity.bot_id,
  requester: { account_id: identity.requester_account_id, is_owner: false, authorized: true }
}

it('reads whose turn it is and how far back they may see', () => {
  expect(readSharedChatTurnContext(contract, identity)).toEqual({
    source: 'contract',
    authorized: true,
    visibleFromSequence: 0
  })
  expect(
    readSharedChatTurnContext({ ...contract, visible_from_sequence: 7 }, identity)
  ).toMatchObject({ visibleFromSequence: 7 })
})

it.each([
  ['an older server', undefined],
  ['a newer version', { ...contract, version: 2 }],
  ['a broken one', { version: 1 }]
])('falls back to what is known here for %s', (_from, raw) => {
  expect(readSharedChatTurnContext(raw, identity)).toEqual({ source: 'local' })
})

it.each([
  ['person', { requester: { ...contract.requester, account_id: 'acct_other' } }],
  ['ownership', { requester: { ...contract.requester, is_owner: true } }],
  ['bot', { bot_id: 'bot_other' }],
  ['chat', { conversation_id: 'conv_other' }]
])('refuses one that names another %s', (_what, over) => {
  expect(() => readSharedChatTurnContext({ ...contract, ...over }, identity)).toThrow(
    SharedChatContextMismatchError
  )
})
