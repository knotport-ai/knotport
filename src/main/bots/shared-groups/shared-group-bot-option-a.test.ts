import { describe, expect, it, vi } from 'vitest'
import { BOT_QUIET_MARKER, resolveDeliverableBotReply } from '../../../shared/bot-quiet-result'
import type {
  AgentRunSnapshot,
  ClaimedAgentRunSnapshot
} from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { WithSyncAuth } from '../../people/people-service'
import { makeTestBot } from '../bot.test-fixture'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import { UnsupportedConfinedBotAgentError } from './non-owner-confinement-enforcement'
import { SharedGroupBotRunner } from './shared-group-bot-runner'

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const LIN_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const RUN_ID = '0193a610-3300-7000-8001-112233445577'
const LEASE_TOKEN = '8d4c3b2a-1111-7222-8333-445566778899'
const BOT_ID = BotIdSchema.parse('bot_remember_anything')
const DELEGATION_ID = '0193a700-9999-7000-8000-000000000099'
const AUTH = { baseUrl: 'https://cloud.example', accessToken: 'knotport_cs_test' }
const withAuth: WithSyncAuth = async (call) => ({ status: 'ok', value: await call(AUTH) })

function makeClaimed(overrides: Partial<ClaimedAgentRunSnapshot> = {}): ClaimedAgentRunSnapshot {
  return {
    run_id: RUN_ID,
    conversation_id: DM_CONV_ID,
    trigger_message_id: MSG_ID,
    delegation_id: null,
    bot_id: BOT_ID,
    owner_account_id: OWNER_ID,
    requester_account_id: LIN_ID,
    trigger_kind: 'mention',
    frozen_identity: {
      conversation_id: DM_CONV_ID,
      trigger_message_id: MSG_ID,
      trigger_message_sequence: 5,
      bot_id: BOT_ID,
      owner_account_id: OWNER_ID,
      requester_account_id: LIN_ID,
      requester_display_name: 'Lin',
      is_owner_request: false,
      is_requester_owner_contact: true,
      trigger_kind: 'mention',
      joined_in: false
    },
    state: 'claimed',
    claimed_device_id: 'dev_host_1',
    lease_token: LEASE_TOKEN,
    lease_expires_at: '2026-12-07T22:10:45.000Z',
    lease_attempts: 1,
    current_step_label: null,
    started_at: '2026-12-07T22:10:00.120Z',
    created_at: '2026-12-07T22:10:00.000Z',
    ...overrides
  }
}

function makeItemsPort(existing?: Map<string, string>) {
  const added: Parameters<SharedGroupBotItemsPort['add']>[] = []
  const closed: Parameters<SharedGroupBotItemsPort['close']>[] = []
  let seq = 0
  const port: SharedGroupBotItemsPort = {
    add: async (input, actor, scope) => {
      added.push([input, actor, scope])
      seq += 1
      return { uid: `item_${seq}`, eventId: seq, created: true }
    },
    set: async (uid) => {
      seq += 1
      return { uid, eventId: seq }
    },
    close: async (uid, to, note, actor, actsFor) => {
      closed.push([uid, to, note, actor, actsFor])
      seq += 1
      return { uid, eventId: seq }
    },
    ...(existing
      ? {
          findByLink: (kind, ref, ownerBotId) =>
            existing.get(`${kind}:${ref}:${ownerBotId}`) ?? null
        }
      : {})
  }
  return { port, added, closed }
}

describe('Option A item projection and global NO_REPLY suppression', () => {
  it('resolves deliverable replies by suppressing empty/pure NO_REPLY and stripping stray markers', () => {
    expect(resolveDeliverableBotReply('')).toBeNull()
    expect(resolveDeliverableBotReply('   \n  ')).toBeNull()
    expect(resolveDeliverableBotReply(BOT_QUIET_MARKER)).toBeNull()
    expect(resolveDeliverableBotReply(`**${BOT_QUIET_MARKER}**`)).toBeNull()
    expect(resolveDeliverableBotReply(`${BOT_QUIET_MARKER}\n${BOT_QUIET_MARKER}`)).toBeNull()
    expect(resolveDeliverableBotReply(`${BOT_QUIET_MARKER}\nHere is the answer.`)).toBe(
      'Here is the answer.'
    )
    expect(resolveDeliverableBotReply(`Here is the answer.\n${BOT_QUIET_MARKER}`)).toBe(
      'Here is the answer.'
    )
  })

  it('eagerly projects delegation runs and reuses an existing linked Bot Item without duplicating', async () => {
    const claimed = makeClaimed({
      delegation_id: DELEGATION_ID,
      trigger_kind: 'delegation',
      frozen_identity: { ...makeClaimed().frozen_identity, trigger_kind: 'delegation' }
    })
    const fresh = makeItemsPort()
    const runner = new SharedGroupBotRunner({
      listBots: () => [makeTestBot({ id: BOT_ID, name: 'Remember', agent: 'claude' })],
      getDeviceId: () => 'dev_host_1',
      trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [LIN_ID] }),
      withAuth,
      api: {
        listPendingAgentRuns: vi.fn(async () => []),
        claimAgentRun: vi.fn(async () => claimed),
        heartbeatAgentRun: vi.fn(async () => claimed),
        completeAgentRun: vi.fn(),
        sendBotReply: vi.fn(async () => ({}))
      },
      getSessionBinding: async () => null,
      setSessionBinding: async () => undefined,
      readConversationContext: async (conversationId) => ({
        conversationId,
        kind: 'direct',
        title: 'Lin',
        triggerText: 'Check staging health',
        recentMessages: []
      }),
      executeTurn: async () => ({ replyText: 'Staging is green.' }),
      botItems: fresh.port,
      policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' })
    })
    await runner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: DELEGATION_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: LIN_ID,
        trigger_kind: 'delegation',
        state: 'queued',
        created_at: '2026-12-07T22:10:00.000Z'
      }
    })
    expect(fresh.added).toHaveLength(1)
    expect(fresh.added[0]![0]).toMatchObject({
      startedIn: `dm:${DM_CONV_ID}`,
      links: [{ kind: 'delegation', ref: DELEGATION_ID }]
    })
    expect(fresh.closed[0]![1]).toBe('done')

    const existing = new Map([[`delegation:${DELEGATION_ID}:${BOT_ID}`, 'item_existing_1']])
    const deduped = makeItemsPort(existing)
    const dedupedRunner = new SharedGroupBotRunner({
      listBots: () => [makeTestBot({ id: BOT_ID, name: 'Remember', agent: 'claude' })],
      getDeviceId: () => 'dev_host_1',
      trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [LIN_ID] }),
      withAuth,
      api: {
        listPendingAgentRuns: vi.fn(async () => []),
        claimAgentRun: vi.fn(async () => claimed),
        heartbeatAgentRun: vi.fn(async () => claimed),
        completeAgentRun: vi.fn(),
        sendBotReply: vi.fn(async () => ({}))
      },
      getSessionBinding: async () => null,
      setSessionBinding: async () => undefined,
      readConversationContext: async (conversationId) => ({
        conversationId,
        kind: 'direct',
        title: 'Lin',
        triggerText: 'Check staging health',
        recentMessages: []
      }),
      executeTurn: async () => ({ replyText: 'Done.' }),
      botItems: deduped.port,
      policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' })
    })
    await dedupedRunner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: DELEGATION_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: LIN_ID,
        trigger_kind: 'delegation',
        state: 'queued',
        created_at: '2026-12-07T22:10:00.000Z'
      }
    })
    expect(deduped.added).toHaveLength(0)
    expect(deduped.closed[0]![0]).toBe('item_existing_1')
    runner.dispose()
    dedupedRunner.dispose()
  })

  it('suppresses raw NO_REPLY on direct @mentions and offline turns without posting a bubble', async () => {
    const settledSnapshot: AgentRunSnapshot = {
      ...makeClaimed(),
      state: 'quiet',
      reply_message_id: null,
      failure_code: null,
      offline_notified_at: null,
      completed_at: '2026-12-07T22:10:05.000Z'
    }
    const items = makeItemsPort()
    const completeAgentRun = vi.fn(async () => settledSnapshot)
    const sendBotReply = vi.fn()
    const offlineEnqueued: unknown[] = []
    const runner = new SharedGroupBotRunner({
      listBots: () => [makeTestBot({ id: BOT_ID, name: 'Remember', agent: 'claude' })],
      getDeviceId: () => 'dev_host_1',
      trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [LIN_ID] }),
      withAuth,
      api: {
        listPendingAgentRuns: vi.fn(async () => []),
        claimAgentRun: vi.fn(async () => makeClaimed()),
        heartbeatAgentRun: vi.fn(async () => makeClaimed()),
        completeAgentRun,
        sendBotReply
      },
      getSessionBinding: async () => 'bot-group-member-1',
      setSessionBinding: async () => undefined,
      readConversationContext: async (conversationId) => ({
        conversationId,
        kind: 'direct',
        title: 'Lin',
        triggerText: '@Remember thanks',
        recentMessages: []
      }),
      executeTurn: async ({ callbacks }) => {
        await callbacks.onWaiting({ waitNote: 'Checking' })
        return { replyText: `**${BOT_QUIET_MARKER}**` }
      },
      botItems: items.port,
      enqueueOfflineBotReply: async (args) => {
        offlineEnqueued.push(args)
      },
      policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' })
    })

    await runner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: LIN_ID,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-07T22:10:00.000Z'
      }
    })
    expect(sendBotReply).not.toHaveBeenCalled()
    expect(completeAgentRun).toHaveBeenCalledWith(AUTH, {
      runId: RUN_ID,
      leaseToken: LEASE_TOKEN,
      outcome: 'quiet'
    })
    expect(items.added).toHaveLength(1)
    expect(items.closed[0]![1]).toBe('canceled')

    const offlineResult = await runner.runOfflineOwnBotTurn({
      conversationId: DM_CONV_ID,
      conversationKind: 'direct',
      conversationTitle: 'Lin',
      ownerAccountId: OWNER_ID,
      botId: BOT_ID,
      triggerClientMessageId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440000'),
      triggerText: '@Remember noted',
      recentMessages: []
    })
    expect(offlineResult.replyText).toBe('')
    expect(offlineEnqueued).toHaveLength(0)
    runner.dispose()
  })

  it('settles server delegation lifecycle: accepts on start and completes with summary on reply', async () => {
    const claimed = makeClaimed({
      delegation_id: DELEGATION_ID,
      trigger_kind: 'delegation',
      frozen_identity: { ...makeClaimed().frozen_identity, trigger_kind: 'delegation' }
    })
    const accept = vi.fn(async () => ({ ok: false, error: 'delegation-state-conflict' }))
    const complete = vi.fn(async () => ({ ok: true }))
    const decline = vi.fn(async () => ({ ok: true }))
    const onError = vi.fn()
    const runner = new SharedGroupBotRunner({
      listBots: () => [makeTestBot({ id: BOT_ID, name: 'Remember', agent: 'claude' })],
      getDeviceId: () => 'dev_host_1',
      trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [LIN_ID] }),
      withAuth,
      api: {
        listPendingAgentRuns: vi.fn(async () => []),
        claimAgentRun: vi.fn(async () => claimed),
        heartbeatAgentRun: vi.fn(async () => claimed),
        completeAgentRun: vi.fn(),
        sendBotReply: vi.fn(async () => ({}))
      },
      getSessionBinding: async () => null,
      setSessionBinding: async () => undefined,
      readConversationContext: async (conversationId) => ({
        conversationId,
        kind: 'direct',
        title: 'Lin',
        triggerText: 'Check staging health',
        recentMessages: []
      }),
      executeTurn: async () => ({ replyText: 'Staging is healthy and ready.' }),
      delegations: { accept, complete, decline },
      policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' }),
      onError
    })

    await runner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: DELEGATION_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: LIN_ID,
        trigger_kind: 'delegation',
        state: 'queued',
        created_at: '2026-12-07T22:10:00.000Z'
      }
    })

    expect(accept).toHaveBeenCalledWith({ delegationId: DELEGATION_ID })
    expect(complete).toHaveBeenCalledWith({
      delegationId: DELEGATION_ID,
      summary: 'Staging is healthy and ready.'
    })
    expect(decline).not.toHaveBeenCalled()
    // Already-accepted conflict on accept is swallowed cleanly.
    expect(onError).not.toHaveBeenCalled()
    runner.dispose()
  })

  it('declines server delegation with sanitized reason when a delegation-backed run fails or is refused', async () => {
    const claimed = makeClaimed({
      delegation_id: DELEGATION_ID,
      trigger_kind: 'delegation',
      frozen_identity: { ...makeClaimed().frozen_identity, trigger_kind: 'delegation' }
    })
    const accept = vi.fn(async () => ({ ok: true }))
    const complete = vi.fn(async () => ({ ok: true }))
    const decline = vi.fn(async () => ({ ok: true }))
    const runner = new SharedGroupBotRunner({
      listBots: () => [makeTestBot({ id: BOT_ID, name: 'Remember', agent: 'gemini' })],
      getDeviceId: () => 'dev_host_1',
      trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [LIN_ID] }),
      withAuth,
      api: {
        listPendingAgentRuns: vi.fn(async () => []),
        claimAgentRun: vi.fn(async () => claimed),
        heartbeatAgentRun: vi.fn(async () => claimed),
        completeAgentRun: vi.fn(),
        sendBotReply: vi.fn(async () => ({}))
      },
      getSessionBinding: async () => null,
      setSessionBinding: async () => undefined,
      readConversationContext: async (conversationId) => ({
        conversationId,
        kind: 'direct',
        title: 'Lin',
        triggerText: 'Check staging health',
        recentMessages: []
      }),
      executeTurn: async () => {
        throw new UnsupportedConfinedBotAgentError('gemini')
      },
      delegations: { accept, complete, decline },
      policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' })
    })

    await runner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: DELEGATION_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: LIN_ID,
        trigger_kind: 'delegation',
        state: 'queued',
        created_at: '2026-12-07T22:10:00.000Z'
      }
    })

    expect(accept).toHaveBeenCalledWith({ delegationId: DELEGATION_ID })
    expect(complete).not.toHaveBeenCalled()
    expect(decline).toHaveBeenCalledTimes(1)
    expect(decline).toHaveBeenCalledWith({
      delegationId: DELEGATION_ID,
      reason: expect.stringContaining('gemini')
    })
    runner.dispose()
  })
})
