import { describe, expect, it, vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import { makeTestBot } from '../bot.test-fixture'
import {
  BOT_ID,
  DM_CONV_ID,
  OWNER_ID,
  PEER_ID,
  makeClaimedRun,
  withAuth
} from './desktop-shared-group-bot-runner.test-fixture'
import type { SharedConversationHistoryEntry } from './conversation-attribution-prompt'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'
import { SharedGroupBotRunner } from './shared-group-bot-runner'
import type { ExecuteBotTurnInput, SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { readSharedChatTurnContext } from '../../../shared/conversations/shared-chat-context-contract'
import { readRunChatHistory } from './shared-group-bot-chat-history'
import {
  createSharedTurnAuthority,
  mayStillAskBot,
  REQUEST_NO_LONGER_ALLOWED
} from './shared-turn-authority'

const said = (sequence: number, body: string): SharedConversationHistoryEntry => ({
  sequence,
  senderKind: 'person',
  senderName: 'Lin',
  senderId: PEER_ID,
  body,
  createdAt: '2026-12-08T19:00:00.000Z'
})

const DELEGATION_ID = '0193a700-9999-7000-8000-000000000099'

function run(
  requester: 'owner' | 'peer',
  authorized?: boolean,
  visibleFrom: number | null = 5
): ClaimedAgentRunSnapshot {
  const base = makeClaimedRun()
  const isOwner = requester === 'owner'
  const accountId = isOwner ? OWNER_ID : PEER_ID
  return makeClaimedRun({
    requester_account_id: accountId,
    frozen_identity: {
      ...base.frozen_identity,
      requester_account_id: accountId,
      is_owner_request: isOwner
    },
    ...(authorized === undefined
      ? {}
      : {
          context_contract: {
            version: 1,
            conversation_id: DM_CONV_ID,
            bot_id: BOT_ID,
            requester: { account_id: accountId, is_owner: isOwner, authorized },
            visible_from_sequence: visibleFrom
          }
        })
  })
}

function scenario(claimed: ClaimedAgentRunSnapshot, over: Partial<SharedGroupBotRunnerDeps> = {}) {
  const executeTurn = vi.fn(async (_input: ExecuteBotTurnInput) => ({ replyText: 'Healthy.' }))
  const sendBotReply = vi.fn(async () => ({}))
  const ended = {
    ...claimed,
    state: 'quiet' as const,
    reply_message_id: null,
    failure_code: null,
    completed_at: '2026-12-08T19:11:00.000Z',
    offline_notified_at: null
  }
  const completeAgentRun = vi.fn(async (_auth: unknown, _args: { outcome: string }) => ended)
  const runner = new SharedGroupBotRunner({
    listBots: () => [makeTestBot({ id: BOT_ID, name: 'Research', agent: 'claude' })],
    getDeviceId: () => 'dev_desktop_1',
    trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [PEER_ID] }),
    withAuth,
    api: {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun: vi.fn(async () => claimed),
      heartbeatAgentRun: vi.fn(async () => claimed),
      completeAgentRun,
      sendBotReply
    },
    getSessionBinding: async () => 'bot-group-member-1',
    setSessionBinding: async () => undefined,
    readConversationContext: async (conversationId) => ({
      conversationId,
      kind: 'direct',
      title: 'Lin',
      triggerText: 'Check staging health',
      recentMessages: [2, 6].map((sequence) => said(sequence, `message number ${sequence}`))
    }),
    executeTurn,
    botItems: {
      add: async () => ({ uid: 'item_1', eventId: 1, created: true }),
      set: async (uid) => ({ uid, eventId: 2 }),
      close: async (uid) => ({ uid, eventId: 3 })
    },
    policyOptions: () => ({ sandboxRoot: '/tmp/knotport-test-sandboxes' }),
    ...over
  })
  const start = () =>
    runner.handleSyncEvent({ kind: 'agent_run.queued', run: { ...ended, state: 'queued' } })
  return { start, executeTurn, sendBotReply, completeAgentRun }
}

describe('a turn whose requester may no longer ask', () => {
  it.each([
    ['the server says so', run('peer', false), {}],
    ['this computer knows it', run('peer'), { mayStillAsk: () => false }]
  ])('never starts when %s', async (_how, claimed, deps) => {
    const turn = scenario(claimed, deps)
    await turn.start()
    expect(turn.executeTurn).not.toHaveBeenCalled()
    expect(turn.sendBotReply).not.toHaveBeenCalled()
    expect(turn.completeAgentRun.mock.calls[0]?.[1]).toMatchObject({ outcome: 'quiet' })
  })

  it('posts nothing when they are removed while the bot works', async () => {
    let allowed = true
    const settled = async () => ({ ok: true })
    const decline = vi.fn(async (_args: { reason?: string | null }) => ({ ok: true }))
    const handedOver = { ...run('peer'), delegation_id: DELEGATION_ID }
    const turn = scenario(handedOver, {
      delegations: { accept: settled, complete: settled, fail: settled, decline },
      mayStillAsk: () => allowed,
      executeTurn: async () => {
        allowed = false
        return { replyText: 'Healthy.' }
      }
    })
    await turn.start()
    expect(turn.sendBotReply).not.toHaveBeenCalled()
    expect(turn.completeAgentRun).toHaveBeenCalledOnce()
    expect(decline.mock.calls[0]?.[0].reason).toBe(REQUEST_NO_LONGER_ALLOWED)
  })

  it('never holds back the owner’s own turn', async () => {
    const turn = scenario(run('owner', false), { mayStillAsk: () => false })
    await turn.start()
    expect(turn.executeTurn).toHaveBeenCalledOnce()
    expect(turn.sendBotReply).toHaveBeenCalledOnce()
  })
})

describe('what a turn may read of the chat', () => {
  const remembered = [{ asked: said(1, 'Which region?'), answered: said(2, 'Frankfurt.') }]

  it('gives owner and member the same memory, and each only the messages they may see', async () => {
    const readChatMemory = vi.fn(async () => remembered)
    const prompts: string[] = []
    for (const who of ['owner', 'peer'] as const) {
      const turn = scenario(run(who, true), { readChatMemory })
      await turn.start()
      prompts.push(turn.executeTurn.mock.calls[0]![0].prompt)
    }
    const [owner, peer] = prompts
    for (const prompt of prompts) {
      expect(prompt).toContain('<shared_chat_memory>')
      expect(prompt).toContain('Frankfurt.')
      expect(prompt).toContain('message number 6')
    }
    expect(owner).toContain('message number 2')
    expect(peer).not.toContain('message number 2')
    expect(readChatMemory.mock.calls).toHaveLength(2)
  })

  const entries: SharedConversationHistoryEntry[] = [
    said(4, 'before the join'),
    { ...said(6, 'spans the join'), burst: { n: 3, from_seq: 4, span: '1m' } },
    { ...said(8, 'short messages'), burst: { n: 2, from_seq: 7, span: '1m' } },
    {
      ...said(9, 'agreed'),
      inReplyTo: {
        messageId: 'msg_3',
        sequence: 3,
        author: { kind: 'person', id: PEER_ID, name: 'Mei', role: 'other_person' },
        authorKind: 'person',
        snippet: 'the old secret'
      }
    },
    {
      ...said(10, 'still true'),
      // Too far back to be found, so when it was said is not known.
      inReplyTo: {
        messageId: 'msg_1',
        sequence: null,
        author: null,
        authorKind: 'person',
        snippet: 'the oldest secret'
      }
    }
  ]
  const readHistory = async (claimed: ClaimedAgentRunSnapshot) =>
    readRunChatHistory({
      claimed,
      context: {
        conversationId: DM_CONV_ID,
        kind: 'group',
        title: 'Team',
        triggerText: 'and now?',
        recentMessages: entries
      },
      deps: {},
      policy: resolveTurnToolPolicy(claimed.frozen_identity),
      turnContext: readSharedChatTurnContext(claimed.context_contract, claimed.frozen_identity)
    }).then(({ recentMessages }) => recentMessages)

  it('quotes nothing from before the requester joined, in a reply or a run of messages either', async () => {
    const quoted = await readHistory(run('peer', true, 5))
    expect(quoted.map(({ body }) => body)).toEqual(['short messages', 'agreed', 'still true'])
    expect(JSON.stringify(quoted)).not.toMatch(/old secret|oldest secret|Mei/)
  })

  it('quotes the very message the requester joined with', async () => {
    const quoted = await readHistory(run('peer', true, 4))
    expect(quoted.map(({ sequence }) => sequence)).toEqual([4, 6, 8, 9, 10])
  })

  it.each([
    ['a member with no join point', run('peer', true, null)],
    ['a member under an older server', run('peer')],
    ['the owner, whatever join point is named', run('owner', true, 5)]
  ])('leaves the whole history to %s', async (_who, claimed) => {
    expect(await readHistory(claimed)).toEqual(entries)
  })

  it('starts from the later join point of someone who left and came back meanwhile', () => {
    const claimed = run('peer', true, 5)
    const authority = createSharedTurnAuthority({
      claimed,
      policy: resolveTurnToolPolicy(claimed.frozen_identity)
    })
    const seenFrom = (next: ClaimedAgentRunSnapshot) => {
      authority.renewed(next)
      return authority.context
    }
    expect(seenFrom(run('peer', true, 9))).toMatchObject({ visibleFromSequence: 9 })
    expect(seenFrom(run('peer', true, null))).toMatchObject({ visibleFromSequence: 9 })
    expect(seenFrom(run('peer'))).toMatchObject({ visibleFromSequence: 9 })
    expect(authority.isAllowed()).toBe(true)
  })

  it('answers without a memory it could not read', async () => {
    const onError = vi.fn()
    const turn = scenario(run('peer'), {
      onError,
      readChatMemory: async () => {
        throw new Error('locked')
      }
    })
    await turn.start()
    expect(turn.sendBotReply).toHaveBeenCalledOnce()
    expect(turn.executeTurn.mock.calls[0]![0].prompt).not.toContain('<shared_chat_memory>')
    expect(onError).toHaveBeenCalled()
  })
})

describe('mayStillAskBot', () => {
  const claimed = run('peer')
  const snapshot = (group: Record<string, unknown>): ChatSnapshot =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the group's members and bots are read.
    ({
      status: 'ready',
      accountId: OWNER_ID,
      conversationsByPeer: {},
      groups: [{ id: DM_CONV_ID, members: [], botMembers: [], ...group }]
    }) as unknown as ChatSnapshot
  const bot = { botId: BOT_ID, membershipState: 'active', mentionableBy: 'members' }

  it.each([
    [
      'refuses a member who left',
      { members: [{ accountId: PEER_ID, membershipState: 'left' }] },
      false
    ],
    [
      'refuses a bot that was removed',
      { botMembers: [{ ...bot, membershipState: 'left' }] },
      false
    ],
    [
      'refuses a bot now kept to its owner',
      { botMembers: [{ ...bot, mentionableBy: 'owner' }] },
      false
    ],
    [
      'allows an active member',
      { members: [{ accountId: PEER_ID, membershipState: 'active' }], botMembers: [bot] },
      true
    ],
    ['refuses nobody it knows nothing of', {}, true]
  ])('%s', (_what, group, allowed) => {
    expect(mayStillAskBot(snapshot(group), claimed)).toBe(allowed)
  })
})
