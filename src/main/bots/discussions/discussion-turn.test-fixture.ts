import { vi } from 'vitest'
import type { BotAgent } from '../../../shared/bot-types'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import type {
  DiscussionReportIdentity,
  DiscussionRunIdentity,
  DiscussionSteeringMessage
} from '../../../shared/conversations/discussion'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { SyncAuth } from '../../people/people-sync-client'
import { makeTestBot } from '../bot.test-fixture'
import type {
  BotItemOwnerResponseEvent,
  SharedGroupBotItemsPort
} from '../shared-groups/shared-group-bot-item-projector'
import { SharedGroupBotRunner } from '../shared-groups/shared-group-bot-runner'
import type {
  ExecuteBotTurnInput,
  SharedGroupBotRunnerDeps
} from '../shared-groups/shared-group-bot-runner-types'
import { SharedBotPendingApprovalRegistry } from '../shared-groups/shared-bot-pending-approvals'
import type { DiscussionLedgerRecord } from './discussion-ledger-table'
import type { DiscussionsPort } from './discussion-ports'

export const DELEGATION_ID = '0193a700-1111-7000-8000-000000000001'
export const RUN_ID = '0193a610-3300-7000-8001-112233445566'
export const SELF_BOT = BotIdSchema.parse('bot_self')
export const PEER_BOT = BotIdSchema.parse('bot_peer')
const CONVERSATION = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const ORIGIN = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
export const OWNER = AccountIdSchema.parse('acct_11111111111111111111111111111111')
export const PEER_OWNER = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const AUTH: SyncAuth = { baseUrl: 'https://cloud.example', accessToken: 'test' }

export const reply = (text: string, final = false) =>
  `<discussion_reply final="${final}">${text}</discussion_reply>`

type SentReply = {
  body: string
  metadata: object
  clientMessageId: string
  leaseToken: string
}

export const CONSENT: DiscussionLedgerRecord = { kind: 'consent' }

export function makeDiscussionRun(options: {
  /** What the envoy answers, prompt by prompt. */
  responses: (string | (() => string | Promise<string>))[]
  ledger?: DiscussionLedgerRecord[]
  turnIndex?: number
  role?: 'initiator' | 'invitee'
  requester?: typeof OWNER
  /** Fields of a revision 2 discussion, or anything else the server says about the turn. */
  discussion?: Partial<DiscussionRunIdentity>
  signoffTier?: DiscussionsPort['signoffTier']
  ownerWaitMs?: number
  withPort?: boolean
  agent?: BotAgent
  failoverTo?: BotAgent
  steering?: DiscussionSteeringMessage[]
  heartbeatMs?: number
  /** Makes the run the report on the discussion instead of a turn of it. */
  report?: Partial<DiscussionReportIdentity>
}) {
  const turnIndex = options.turnIndex ?? 3
  const requester = options.requester ?? PEER_OWNER
  const claimed: ClaimedAgentRunSnapshot = {
    run_id: RUN_ID,
    conversation_id: CONVERSATION,
    trigger_message_id: ORIGIN,
    delegation_id: DELEGATION_ID,
    bot_id: SELF_BOT,
    owner_account_id: OWNER,
    requester_account_id: requester,
    trigger_kind: 'delegation',
    frozen_identity: {
      conversation_id: CONVERSATION,
      trigger_message_id: ORIGIN,
      trigger_message_sequence: 2,
      bot_id: SELF_BOT,
      owner_account_id: OWNER,
      requester_account_id: requester,
      requester_display_name: 'Ann',
      is_owner_request: requester === OWNER,
      is_requester_owner_contact: true,
      trigger_kind: 'delegation',
      from_bot_id: PEER_BOT,
      joined_in: false,
      ...(options.report
        ? {
            discussion_report: {
              delegation_id: DELEGATION_ID,
              thread_id: 'disc_1',
              topic: 'Export format',
              kind: 'agreed',
              outcome: 'concluded',
              turn_count: turnIndex - 1,
              peer_bot_id: PEER_BOT,
              peer_owner_account_id: PEER_OWNER,
              origin_message_id: ORIGIN,
              ...options.report
            }
          }
        : {
            discussion: {
              delegation_id: DELEGATION_ID,
              thread_id: 'disc_1',
              role: options.role ?? 'invitee',
              turn_index: turnIndex,
              topic: 'Export format',
              turn_budget: 6,
              max_turns: 20,
              peer_bot_id: PEER_BOT,
              origin_message_id: ORIGIN,
              ...options.discussion,
              ...(options.steering ? { steering_messages: options.steering } : {})
            }
          })
    },
    state: 'claimed',
    claimed_device_id: 'dev_1',
    lease_token: 'lease',
    lease_expires_at: '2026-12-08T19:10:45.000Z',
    lease_attempts: 1,
    current_step_label: null,
    started_at: '2026-12-08T19:10:00.120Z',
    created_at: '2026-12-08T19:10:00.000Z'
  }
  const ledger = options.ledger ?? [CONSENT]
  const registry = new SharedBotPendingApprovalRegistry()
  const turns: ExecuteBotTurnInput[] = []
  const labels: string[] = []
  let itemReply: ((event: BotItemOwnerResponseEvent) => void) | null = null

  const items = {
    add: vi.fn(async () => ({ uid: 'item_1', eventId: 1, created: true })),
    set: vi.fn(async (uid: string) => ({ uid, eventId: 2 })),
    close: vi.fn(async (uid: string) => ({ uid, eventId: 3 })),
    comment: vi.fn(async (uid: string) => ({ uid, eventId: 4 })),
    watchOwnerResponse: ({ onResponse }) => {
      itemReply = onResponse
      return () => {
        itemReply = null
      }
    }
  } satisfies SharedGroupBotItemsPort
  const delegations = {
    accept: vi.fn(async () => ({ ok: true })),
    complete: vi.fn(async () => ({ ok: true })),
    decline: vi.fn(async () => ({ ok: true })),
    fail: vi.fn(async () => ({ ok: true }))
  }
  const port = {
    readTranscript: vi.fn(async () => ({
      opening: 'Which export format should both use?',
      turns: Array.from({ length: turnIndex - 1 }, (_, index) => ({
        index: index + 1,
        own: index % 2 === 0,
        text: `Turn text ${index + 1}`
      })),
      botName: 'Self Bot',
      ownerName: 'Olive',
      peerBotName: 'Peer Bot',
      peerOwnerName: 'Ann'
    })),
    ledger: {
      read: vi.fn(async () => [...ledger]),
      add: vi.fn(async (_scope: unknown, _key: unknown, record: DiscussionLedgerRecord) => {
        ledger.push(record)
      })
    },
    signoffTier: vi.fn<DiscussionsPort['signoffTier']>(
      options.signoffTier ?? (async () => 'ask_every_time')
    ),
    conclude: vi.fn(async () => ({ ok: true })),
    cancelRun: vi.fn(async () => undefined),
    ownerWaitMs: options.ownerWaitMs
  } satisfies DiscussionsPort
  const api = {
    listPendingAgentRuns: vi.fn(async () => []),
    claimAgentRun: vi.fn(async () => claimed),
    heartbeatAgentRun: vi.fn(async (_auth: SyncAuth, args: { stepLabel?: string | null }) => {
      labels.push(args.stepLabel ?? '')
      return structuredClone(claimed)
    }),
    completeAgentRun: vi.fn(async () => ({
      ...claimed,
      reply_message_id: null,
      failure_code: null,
      offline_notified_at: null,
      completed_at: null
    })),
    sendBotReply: vi.fn(async () => ({}))
  }
  const onTurnFailed = vi.fn()
  const deps: SharedGroupBotRunnerDeps = {
    listBots: () => [
      makeTestBot({ id: SELF_BOT, name: 'Self Bot', agent: options.agent ?? 'claude' })
    ],
    getDeviceId: () => 'dev_1',
    withAuth: async (call) => ({ status: 'ok', value: await call(AUTH) }),
    api,
    getSessionBinding: async () => 'member-session',
    setSessionBinding: async () => {},
    readConversationContext: async () => ({
      conversationId: CONVERSATION,
      kind: 'group',
      title: 'Plans',
      triggerText: 'Which export format should both use?',
      triggerThread: null,
      recentMessages: []
    }),
    executeTurn: async (input) => {
      turns.push(input)
      const next = options.responses[turns.length - 1]
      if (next === undefined) {
        throw new Error('The envoy was prompted once too often.')
      }
      return { replyText: typeof next === 'string' ? next : await next() }
    },
    ...(options.failoverTo
      ? {
          resolveFailoverProvider: async ({ reason }) =>
            reason === 'reactive' ? { agent: options.failoverTo!, notice: 'Switched.' } : null
        }
      : {}),
    botItems: items,
    delegations,
    ...(options.withPort === false ? {} : { discussions: port }),
    approvalRegistry: registry,
    stepThrottleMs: 0,
    ...(options.heartbeatMs ? { heartbeatIntervalMs: options.heartbeatMs } : {}),
    stopSession: vi.fn(async () => undefined),
    onTurnFailed,
    onError: vi.fn()
  }
  const runner = new SharedGroupBotRunner(deps)
  return {
    /** Someone mentions the bot in the main chat while its turn runs. */
    steer: async (message: DiscussionSteeringMessage) => {
      const { discussion } = claimed.frozen_identity
      discussion!.steering_messages = [...(discussion!.steering_messages ?? []), message]
      const beats = api.heartbeatAgentRun.mock.calls.length
      await vi.waitUntil(() => api.heartbeatAgentRun.mock.calls.length > beats)
    },
    runner,
    api,
    delegations,
    items,
    labels,
    ledger,
    onTurnFailed,
    port,
    registry,
    turns,
    start: () =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runner reads only these members of the fixture.
      runner.handleSyncEvent({ kind: 'agent_run.queued', run: claimed } as unknown as Parameters<
        SharedGroupBotRunner['handleSyncEvent']
      >[0]),
    pending: () => vi.waitUntil(() => registry.list()[0]),
    answerOnCard: (
      response: Parameters<SharedBotPendingApprovalRegistry['resolveLocalApproval']>[2]
    ) => {
      const entry = registry.list()[0]!
      registry.resolveLocalApproval(entry.sessionId, entry.promptId, response)
    },
    answerOnItem: (event: BotItemOwnerResponseEvent) => itemReply?.(event),
    sent: () =>
      api.sendBotReply.mock.calls.map(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runner passes the auth and these members.
        (call) => (call as unknown as [SyncAuth, SentReply])[1]
      )
  }
}
