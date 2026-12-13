import { describe, expect, it } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { DelegationItemBridge } from './delegation-item-bridge'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'

const ALICE_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const BOB_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
const DEL_ID = DelegationIdSchema.parse('0193a700-1111-7000-8000-000000000001')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const OP_ID = '0193a700-1111-7000-8000-000000000004'
const BOT_A = BotIdSchema.parse('bot_alice')
const BOT_B = BotIdSchema.parse('bot_bob')

function makeDelegation(overrides: Partial<DelegationSnapshot> = {}): DelegationSnapshot {
  return {
    delegation_id: DEL_ID,
    conversation_id: CONV_ID,
    origin_message_id: MSG_ID,
    client_operation_id: OP_ID,
    from_kind: 'bot',
    from_account_id: ALICE_ID,
    from_bot_id: BOT_A,
    to_kind: 'bot',
    to_account_id: BOB_ID,
    to_bot_id: BOT_B,
    passed_from_bot_id: null,
    purpose: 'handoff',
    subject: 'Check staging rollout',
    details: 'Verify error budget before promoting.',
    pass_to_owner: true,
    state: 'requested',
    resume_to: null,
    question_text: null,
    question_asker_kind: null,
    question_asker_id: null,
    result_text: null,
    result_attachment_ids: [],
    decline_reason: null,
    version: 1,
    created_at: '2026-12-09T19:00:00Z',
    updated_at: '2026-12-09T19:00:00Z',
    settled_at: null,
    ...overrides
  }
}

function makeFakeItemsPort() {
  const added: Parameters<SharedGroupBotItemsPort['add']>[] = []
  const sets: Parameters<SharedGroupBotItemsPort['set']>[] = []
  const closed: Parameters<SharedGroupBotItemsPort['close']>[] = []
  const linkIndex = new Map<string, string>()
  let seq = 0
  const port: SharedGroupBotItemsPort = {
    add: async (input, actor, scope) => {
      added.push([input, actor, scope])
      seq += 1
      const uid = `item_${seq}`
      for (const link of input.links ?? []) {
        linkIndex.set(`${link.kind}:${link.ref}:${input.ownerBotId}`, uid)
      }
      return { uid, eventId: seq, created: true }
    },
    set: async (uid, changes, actor) => {
      sets.push([uid, changes, actor])
      seq += 1
      return { uid, eventId: seq }
    },
    close: async (uid, to, note, actor, actsFor) => {
      closed.push([uid, to, note, actor, actsFor])
      seq += 1
      return { uid, eventId: seq }
    },
    findByLink: (kind, ref, ownerBotId) => linkIndex.get(`${kind}:${ref}:${ownerBotId}`) ?? null
  }
  return { port, added, sets, closed }
}

describe('DelegationItemBridge (bot_to_bot dual-side item projection)', () => {
  it('tracks sender-side waiting -> needs_you -> done item for locally owned sender Bot', async () => {
    const fake = makeFakeItemsPort()
    const bridge = new DelegationItemBridge({
      items: fake.port,
      findItemByDelegationId: (delId, botId, scope) =>
        fake.port.findByLink?.('delegation', delId, botId, scope) ?? null,
      isLocalBot: (botId) => botId === BOT_A,
      ownerAccountId: () => ALICE_ID,
      resolveConversationInfo: () => ({ kind: 'group', title: 'Release room' }),
      resolveMemberSessionId: async (_convId, botId) => `bot-group-member-${botId}`,
      resolveBotName: (_convId, botId) => (botId === BOT_B ? 'BobOpenBot' : 'AliceBot')
    })

    const uid1 = await bridge.syncDelegation(makeDelegation({ state: 'requested' }))
    expect(uid1).toBe('item_1')
    expect(fake.added).toHaveLength(1)
    expect(fake.added[0]![0]).toMatchObject({
      ownerBotId: BOT_A,
      actsForAccounts: null,
      links: [{ kind: 'delegation', ref: DEL_ID }]
    })
    expect(fake.sets.at(-1)?.[1]).toMatchObject({
      status: 'waiting',
      note: 'Waiting on BobOpenBot'
    })

    // Repeated update does not duplicate the sender item.
    const uid2 = await bridge.syncDelegation(
      makeDelegation({ state: 'asked_back', question_text: 'Which region?', version: 2 })
    )
    expect(uid2).toBe('item_1')
    expect(fake.added).toHaveLength(1)
    expect(fake.sets.at(-1)?.[1]).toMatchObject({ status: 'needs_you' })

    await bridge.syncDelegation(
      makeDelegation({ state: 'done', result_text: 'Staging is healthy.', version: 3 })
    )
    expect(fake.closed).toHaveLength(1)
    expect(fake.closed[0]![0]).toBe('item_1')
    expect(fake.closed[0]![1]).toBe('done')
  })

  it('tracks receiver-side non-owner item without duplicating when both sides are local', async () => {
    const fake = makeFakeItemsPort()
    const sameOwnerBridge = new DelegationItemBridge({
      items: fake.port,
      findItemByDelegationId: (delId, botId, scope) =>
        fake.port.findByLink?.('delegation', delId, botId, scope) ?? null,
      isLocalBot: (botId) => botId === BOT_A || botId === BOT_B,
      ownerAccountId: () => ALICE_ID,
      resolveConversationInfo: () => ({ kind: 'direct', title: 'Bob' }),
      resolveMemberSessionId: async (_convId, botId) => `bot-group-member-${botId}`,
      resolveBotName: (_convId, botId) => (botId === BOT_B ? 'HelperBot' : 'LeadBot')
    })

    await sameOwnerBridge.syncDelegation(
      makeDelegation({ from_account_id: ALICE_ID, to_account_id: ALICE_ID, state: 'accepted' })
    )
    // Exactly 1 item for receiver Bot B and 1 item for sender Bot A.
    expect(fake.added).toHaveLength(2)
    expect(fake.added.map(([input]) => input.ownerBotId)).toEqual([BOT_B, BOT_A])

    // Syncing again reuses both existing items with zero duplicates.
    await sameOwnerBridge.syncDelegation(
      makeDelegation({
        from_account_id: ALICE_ID,
        to_account_id: ALICE_ID,
        state: 'done',
        result_text: 'All checks passed.',
        version: 2
      })
    )
    expect(fake.added).toHaveLength(2)
    expect(fake.closed).toHaveLength(2)
  })
})
