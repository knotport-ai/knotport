import { describe, expect, it, vi } from 'vitest'
import { projectDelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { BEN, CONV_ID, makeBotDelegation } from '../../people/chat/chat-store-test-fixtures'
import type { OwnerCommandVerifier } from '../../security/owner-command-verifier'
import { makeTestBot } from '../bot.test-fixture'
import { DelegatedRequestUnavailableError, type DelegatedRequest } from './delegated-request'
import { readDesktopConversationContext } from './desktop-shared-group-bot-context'
import {
  BOT_ID,
  OWNER_ID,
  PEER_ID,
  RUN_ID,
  makeClaimedRun,
  withAuth
} from './desktop-shared-group-bot-runner.test-fixture'
import { PRE_EXEC_APPROVAL_TIMEOUT_MS } from './non-owner-pre-execution-gate'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'
import { makeDirectChat, messageIdAt } from './people-direct-chat.test-fixture'
import { SharedBotPendingApprovalRegistry } from './shared-bot-pending-approvals'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import { SharedGroupBotRunner } from './shared-group-bot-runner'

const LONG_DETAILS = `Compare the three vendors.\n${'Weigh cost, then support. '.repeat(40)}\nEnd with a pick.`
const DELEGATION = makeBotDelegation({ subject: 'Pick a vendor', details: LONG_DETAILS })

/** A delegation as the server puts it in the chat: its message holds the subject and nothing more. */
function delegationChat(metadata: Record<string, unknown> = {}) {
  const { chat } = makeDirectChat([
    [
      1,
      BEN,
      DELEGATION.subject,
      { delegation_id: DELEGATION.delegation_id, ...metadata },
      { kind: 'delegation' }
    ]
  ])
  const get = vi.fn(async () => ({
    ok: true as const,
    value: {
      delegation: projectDelegationSnapshot(DELEGATION),
      events: [],
      steering: [],
      comments: []
    }
  }))
  Object.assign(chat, { delegations: { get } })
  const read = () =>
    readDesktopConversationContext({
      chat,
      conversationId: CONV_ID,
      triggerMessageId: messageIdAt(1),
      triggerSequence: 1
    })
  return { chat, get, read }
}

describe('reading the delegation behind a trigger', () => {
  it('reads the details its message leaves out', async () => {
    const { get, read } = delegationChat()
    const context = await read()
    expect(context.triggerText).toBe('Pick a vendor')
    expect(context.delegatedRequest).toEqual({ subject: 'Pick a vendor', details: LONG_DETAILS })
    expect(get).toHaveBeenCalledWith({ delegationId: DELEGATION.delegation_id })
  })

  it('leaves a discussion to its own turns', async () => {
    const { get, read } = delegationChat({ discussion_thread_id: 'disc_1' })
    expect((await read()).delegatedRequest).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
  })

  it('fails instead of answering the subject alone', async () => {
    const { chat, read } = delegationChat()
    Object.assign(chat, {
      delegations: { get: async () => ({ ok: false, error: { kind: 'unreachable' } }) }
    })
    await expect(read()).rejects.toThrow(DelegatedRequestUnavailableError)
  })
})

function makeRunner(options: {
  triggerText: string
  delegatedRequest?: DelegatedRequest
  delegated?: boolean
  trusted?: boolean
}) {
  const delegated = options.delegated ?? true
  const base = makeClaimedRun()
  const claimed = makeClaimedRun({
    delegation_id: delegated ? DELEGATION.delegation_id : null,
    requester_account_id: PEER_ID,
    trigger_kind: delegated ? 'delegation' : 'mention',
    frozen_identity: {
      ...base.frozen_identity,
      requester_account_id: PEER_ID,
      requester_display_name: 'Ben',
      is_owner_request: false,
      trigger_kind: delegated ? 'delegation' : 'mention'
    }
  })
  const executeTurn = vi.fn(async (_input: { prompt: string }) => ({ replyText: 'Vendor B.' }))
  const verifyClaimedAgentRun = vi.fn<OwnerCommandVerifier['verifyClaimedAgentRun']>(() => ({
    ok: true,
    verified: false,
    reason: 'non_owner_run'
  }))
  const close = vi.fn<SharedGroupBotItemsPort['close']>(async (uid) => ({ uid, eventId: 9 }))
  const heartbeatAgentRun = vi.fn(async () => claimed)
  const completeAgentRun = vi.fn()
  const sendBotReply = vi.fn(async () => ({}))
  const decline = vi.fn(async () => ({ ok: true }))
  const onError = vi.fn()
  const registry = new SharedBotPendingApprovalRegistry()
  const runner = new SharedGroupBotRunner({
    listBots: () => [makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })],
    getDeviceId: () => 'dev_desktop_1',
    trustStore: createInMemoryNonOwnerTrustStore(options.trusted ? { [BOT_ID]: [PEER_ID] } : {}),
    approvalRegistry: registry,
    withAuth,
    api: {
      listPendingAgentRuns: async () => [],
      claimAgentRun: async () => claimed,
      heartbeatAgentRun,
      completeAgentRun,
      sendBotReply
    },
    getSessionBinding: async () => 'bot-group-member-1',
    setSessionBinding: async () => undefined,
    readConversationContext: async (conversationId) => ({
      conversationId,
      kind: 'direct',
      title: 'Ben',
      triggerText: options.triggerText,
      delegatedRequest: options.delegatedRequest,
      recentMessages: []
    }),
    executeTurn,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a run calls only this method.
    ownerCommandVerifier: { verifyClaimedAgentRun } as unknown as OwnerCommandVerifier,
    delegations: {
      accept: async () => ({ ok: true }),
      complete: async () => ({ ok: true }),
      fail: async () => ({ ok: true }),
      decline
    },
    botItems: {
      add: async () => ({ uid: 'item_1', eventId: 1, created: true }),
      set: async (uid) => ({ uid, eventId: 2 }),
      close
    },
    policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' }),
    onError
  })
  const run = () =>
    runner.handleSyncEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: claimed.conversation_id,
        trigger_message_id: claimed.trigger_message_id,
        delegation_id: claimed.delegation_id,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: PEER_ID,
        trigger_kind: claimed.trigger_kind,
        state: 'queued',
        created_at: claimed.created_at
      }
    })
  return {
    run,
    runner,
    registry,
    executeTurn,
    verifyClaimedAgentRun,
    close,
    heartbeatAgentRun,
    completeAgentRun,
    sendBotReply,
    decline,
    onError
  }
}

describe('a delegated turn', () => {
  it.each(['Pick a vendor', ''])('gets the full details when its message says %j', async (text) => {
    const made = makeRunner({
      triggerText: text,
      delegatedRequest: { subject: 'Pick a vendor', details: LONG_DETAILS },
      trusted: true
    })
    await made.run()

    expect(LONG_DETAILS.length).toBeGreaterThan(240)
    const { prompt } = made.executeTurn.mock.calls[0]![0]
    const request = prompt.slice(prompt.indexOf('Trigger message ('))
    expect(request).toContain('Pick a vendor\n\nDetails of this delegated request:\n')
    expect(request).toContain(LONG_DETAILS)
    expect(made.verifyClaimedAgentRun.mock.calls[0]![1]).toBe(`Pick a vendor\n${LONG_DETAILS}`)
    made.runner.dispose()
  })

  it('reads as before without details', async () => {
    const made = makeRunner({
      triggerText: 'Pick a vendor',
      delegatedRequest: { subject: 'Pick a vendor', details: '' },
      trusted: true
    })
    await made.run()
    expect(made.executeTurn.mock.calls[0]![0].prompt).toMatch(/:\nPick a vendor$/)
    expect(made.verifyClaimedAgentRun.mock.calls[0]![1]).toBe('Pick a vendor')
    made.runner.dispose()
  })
})

describe('an approval the owner never answers', () => {
  async function runUntilTimeout(delegated: boolean) {
    vi.useFakeTimers()
    try {
      const made = makeRunner({
        triggerText: 'Pick a vendor',
        delegatedRequest: { subject: 'Pick a vendor', details: LONG_DETAILS },
        delegated
      })
      const done = made.run()
      await vi.advanceTimersByTimeAsync(PRE_EXEC_APPROVAL_TIMEOUT_MS - 1_000)
      const [pending] = made.registry.list()
      const settledEarly = made.close.mock.calls.length > 0
      await vi.advanceTimersByTimeAsync(1_000)
      await done
      const heartbeats = made.heartbeatAgentRun.mock.calls.length
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      made.runner.dispose()
      return {
        ...made,
        pending,
        settledEarly,
        laterHeartbeats: made.heartbeatAgentRun.mock.calls.length - heartbeats
      }
    } finally {
      vi.useRealTimers()
    }
  }

  it('declines a mention, stops the heartbeat and says it timed out', async () => {
    const made = await runUntilTimeout(false)
    expect(made.pending?.requestText).toContain('Details of this delegated request')
    expect(made.settledEarly).toBe(false)
    expect(made.executeTurn).not.toHaveBeenCalled()
    expect(made.completeAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'quiet' })
    )
    expect(made.close.mock.calls.map(([, to, note]) => [to, note])).toEqual([
      ['canceled', "The bot's owner did not approve in time."]
    ])
    expect(made.registry.list()).toEqual([])
    expect(made.laterHeartbeats).toBe(0)
    expect(made.onError).not.toHaveBeenCalled()
  })

  it('declines a delegation with the same reason', async () => {
    const made = await runUntilTimeout(true)
    expect(made.executeTurn).not.toHaveBeenCalled()
    expect(made.sendBotReply).toHaveBeenCalledTimes(1)
    expect(made.decline).toHaveBeenCalledExactlyOnceWith({
      delegationId: DELEGATION.delegation_id,
      reason: "The bot's owner did not approve in time."
    })
  })
})
