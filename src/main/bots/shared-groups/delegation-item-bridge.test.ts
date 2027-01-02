import { describe, expect, it, vi } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import { DelegationItemBridge } from './delegation-item-bridge'
import { followSentDelegationRun } from './sent-delegation-run'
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

describe('what a handed-over item is part of', () => {
  it('ties the receiver’s item to the sender’s, and the sender’s to the run that sent it, once', async () => {
    const fake = makeFakeItemsPort()
    const adoptLineage = vi.fn(async () => {})
    const lineage = { parentRunId: 'run_1', origin: { conversationId: CONV_ID, runId: 'run_1' } }
    const bridge = new DelegationItemBridge({
      items: { ...fake.port, adoptLineage },
      findItemByDelegationId: (delId, botId, scope) =>
        fake.port.findByLink?.('delegation', delId, botId, scope) ?? null,
      isLocalBot: () => true,
      ownerAccountId: () => ALICE_ID,
      resolveConversationInfo: () => ({ kind: 'group', title: 'Release room' }),
      resolveMemberSessionId: async (_convId, botId) => `bot-group-member-${botId}`,
      lineageOf: () => lineage
    })
    const both = makeDelegation({ to_account_id: ALICE_ID, state: 'accepted' })
    await bridge.syncDelegation(both)
    await bridge.syncDelegation({ ...both, version: 2 })
    const scope = { accountId: ALICE_ID, conversationId: CONV_ID }
    const uidOf = (botId: typeof BOT_A) =>
      fake.port.findByLink?.('delegation', DEL_ID, botId, scope)
    expect(adoptLineage.mock.calls).toEqual([
      [uidOf(BOT_B), { parentItemId: uidOf(BOT_A) }, scope],
      [uidOf(BOT_A), lineage, scope]
    ])
  })

  it('ties a receiver’s item to the run another account sent it from', async () => {
    const fake = makeFakeItemsPort()
    const adoptLineage = vi.fn(async () => {})
    const bridge = new DelegationItemBridge({
      items: { ...fake.port, adoptLineage },
      findItemByDelegationId: (delId, botId, scope) =>
        fake.port.findByLink?.('delegation', delId, botId, scope) ?? null,
      isLocalBot: (botId) => botId === BOT_B,
      ownerAccountId: () => BOB_ID,
      resolveConversationInfo: () => ({ kind: 'group', title: 'Release room' }),
      resolveMemberSessionId: async (_convId, botId) => `bot-group-member-${botId}`
    })
    const uid = await bridge.syncDelegation(
      makeDelegation({
        to_account_id: BOB_ID,
        origin_chain: { parent_run_id: 'run_1', parent_item_ref: null }
      })
    )
    expect(adoptLineage.mock.calls).toEqual([
      [uid, { parentRunId: 'run_1' }, { accountId: BOB_ID, conversationId: CONV_ID }]
    ])
  })
})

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

  it('settles the asking side even when the run already closed the receiving side', async () => {
    const fake = makeFakeItemsPort()
    const close = fake.port.close
    const bridge = new DelegationItemBridge({
      items: {
        ...fake.port,
        close: (...args) =>
          args[3].botId === BOT_B ? Promise.reject(new Error('No such item.')) : close(...args)
      },
      findItemByDelegationId: (delId, botId, scope) =>
        fake.port.findByLink?.('delegation', delId, botId, scope) ?? null,
      isLocalBot: () => true,
      ownerAccountId: () => ALICE_ID,
      resolveConversationInfo: () => ({ kind: 'group', title: 'Release room' }),
      resolveMemberSessionId: async (_convId, botId) => `bot-group-member-${botId}`
    })
    const own = { to_account_id: ALICE_ID }
    await bridge.syncDelegation(makeDelegation(own))
    // Named after its subject: the details are its description.
    expect(fake.added.map(([input]) => input.title)).toEqual([
      'Check staging rollout',
      'Check staging rollout'
    ])
    expect(fake.added[0]![0].description).toContain('Verify error budget')
    await expect(
      bridge.syncDelegation(
        makeDelegation({ ...own, state: 'done', result_text: 'Healthy.', version: 3 })
      )
    ).rejects.toThrow('No such item.')
    expect(fake.closed).toEqual([expect.arrayContaining(['item_3', 'done'])])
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

describe('what the item of work sent away says while it is out', () => {
  const RUN_ID = '0193a700-1111-7000-8000-000000000009'
  const listed = {
    id: DEL_ID,
    conversationId: CONV_ID,
    fromKind: 'bot',
    fromAccountId: ALICE_ID,
    fromBotId: BOT_A,
    toAccountId: BOB_ID,
    toBotId: BOT_B,
    state: 'requested'
  }

  function setUp(localBot = BOT_A, owner = ALICE_ID) {
    const fake = makeFakeItemsPort()
    const makeBridge = () =>
      new DelegationItemBridge({
        items: fake.port,
        findItemByDelegationId: (delId, botId, scope) =>
          fake.port.findByLink?.('delegation', delId, botId, scope) ?? null,
        isLocalBot: (botId) => botId === localBot,
        ownerAccountId: () => owner,
        resolveConversationInfo: () => ({ kind: 'group', title: 'Release room' }),
        resolveMemberSessionId: async (_convId, botId) => `bot-group-member-${botId}`,
        resolveBotName: () => 'BobBot'
      })
    const list = vi.fn(async () => ({ ok: true, value: [listed] }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: following a run reads only this member.
    const chat = { delegations: { list } } as unknown as ChatService
    const identity = {
      run_id: RUN_ID,
      conversation_id: CONV_ID,
      bot_id: BOT_B,
      owner_account_id: BOB_ID,
      trigger_message_id: MSG_ID,
      delegation_id: DEL_ID
    }
    const step = (bridge: DelegationItemBridge, stepLabel: string) =>
      followSentDelegationRun({
        event: {
          kind: 'agent_run.progress',
          progress: {
            ...identity,
            state: 'working',
            started_at: null,
            step_label: stepLabel,
            lease_expires_at: null
          }
        },
        chat,
        bridge
      })
    const offline = (bridge: DelegationItemBridge) =>
      followSentDelegationRun({
        event: { kind: 'agent_run.offline', offline: identity },
        chat,
        bridge
      })
    const last = () => fake.sets.at(-1)?.[1]
    return { ...fake, makeBridge, list, step, offline, last }
  }

  it('says whether the peer waits for its owner, works or is offline, once each', async () => {
    const { makeBridge, step, offline, last, sets } = setUp()
    const bridge = makeBridge()
    await bridge.syncDelegation(makeDelegation())
    expect(last()).toMatchObject({
      status: 'waiting',
      note: 'Waiting on BobBot',
      waitsOn: 'dependency'
    })
    await step(bridge, 'Waiting for owner approval')
    expect(last()).toMatchObject({
      status: 'waiting',
      note: 'Waiting on BobBot · its owner has yet to approve',
      waitsOn: 'person'
    })
    await bridge.syncDelegation(makeDelegation({ state: 'accepted', version: 2 }))
    expect(last()).toMatchObject({ note: 'Waiting on BobBot · working on it' })
    const written = sets.length
    await step(bridge, 'Reading files')
    await step(bridge, 'Writing reply')
    expect(sets).toHaveLength(written)
    await offline(bridge)
    expect(last()).toMatchObject({
      note: 'Waiting on BobBot · its computer is offline',
      waitsOn: 'event'
    })
  })

  it('goes on after a restart, from what the chat remembers', async () => {
    const { makeBridge, step, last, list } = setUp()
    await makeBridge().syncDelegation(makeDelegation())
    await step(makeBridge(), 'Reading files')
    expect(list).toHaveBeenCalledWith({ conversationId: CONV_ID, state: 'open' })
    expect(last()).toMatchObject({ note: 'Waiting on BobBot · working on it' })
  })

  it('leaves a question for the owner in place while the run goes on', async () => {
    const { makeBridge, step, last } = setUp()
    const bridge = makeBridge()
    await bridge.syncDelegation(makeDelegation({ state: 'asked_back', question_text: 'Where?' }))
    await step(bridge, 'Reading files')
    expect(last()).toMatchObject({ status: 'needs_you' })
  })

  it('puts a failure to the owner with its reason, once', async () => {
    const { makeBridge, closed, sets } = setUp()
    const bridge = makeBridge()
    await bridge.syncDelegation(makeDelegation())
    const failed = makeDelegation({
      state: 'failed',
      decline_reason: "The bot's owner did not approve in time.",
      version: 2
    })
    await bridge.syncDelegation(failed)
    await bridge.syncDelegation(failed)
    const asked = sets.filter(([, changes]) => changes.status === 'needs_you')
    expect(asked).toHaveLength(1)
    expect(JSON.stringify(asked[0]![1].ask)).toContain(
      "BobBot couldn't finish: The bot's owner did not approve in time."
    )
    expect(closed).toHaveLength(0)
  })

  it('does not call work begun on the receiving side before it is accepted', async () => {
    const { makeBridge, last, sets } = setUp(BOT_B, BOB_ID)
    const bridge = makeBridge()
    await bridge.syncDelegation(makeDelegation())
    expect(last()).toMatchObject({ status: 'waiting', note: 'Not started yet' })
    await bridge.syncDelegation(makeDelegation())
    expect(sets).toHaveLength(1)
    await bridge.syncDelegation(makeDelegation({ state: 'accepted', version: 2 }))
    expect(last()).toMatchObject({ status: 'working' })
  })
})
