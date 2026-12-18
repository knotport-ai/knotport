import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { BotTurnFailureError } from '../../../shared/bots/bot-turn-failure'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type * as LedgerModule from '../../providers/failover/provider-limit-ledger'
import type * as SessionFailoverActions from '../../providers/failover/session-failover-actions'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type * as BotAgentChoices from '../../runtime/rpc/methods/bots-agent-choices'
import { sharedConversationWords } from '../bot-owner-failover-notice'
import { makeTestBot } from '../bot.test-fixture'
import { createDesktopSharedGroupBotRunner } from './desktop-shared-group-bot-runner'
import {
  BOT_ID,
  MSG_ID,
  PEER_ID,
  makeClaimedRun,
  makeFakeChat,
  withAuth
} from './desktop-shared-group-bot-runner.test-fixture'
import {
  formatSanitizedBotFailureReply,
  MEMBER_BOT_FAILURE_REPLY,
  UnsupportedConfinedBotAgentError
} from './non-owner-confinement-enforcement'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'

const NOW = 1_765_300_000_000
const FAR_FUTURE = 4_102_444_800_000
const HOME_SESSION_ID = 'fixture-running-home'

const menuMock = vi.hoisted(() => {
  const rows: { kind: string; agent: string }[] = [{ kind: 'chat', agent: 'codex' }]
  return { rows }
})
const ownerNotes = vi.hoisted(() => {
  const notes: { sessionId: string; id: string; text: string; tone: string }[] = []
  return { notes }
})
const ledgerClock = vi.hoisted(() => ({ now: 1_765_300_000_000 }))

vi.mock('../../runtime/rpc/methods/bots-agent-choices', async (original) => {
  const methods = await original<typeof BotAgentChoices>()
  return {
    ...methods,
    hostBotAgentMenu: async () => ({
      state: 'settled',
      rows: menuMock.rows,
      detection: { detectedIds: menuMock.rows.map((row) => row.agent) }
    })
  }
})
// The owner's Home chat runs on this host; what failover writes into it is recorded, not written.
vi.mock('../bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        getRecord: (id: string) =>
          id === 'fixture-running-home' ? { sessionId: id, provider: 'claude' } : null
      }
    }
  })
}))
vi.mock('../../providers/failover/session-failover-actions', async (original) => {
  const actions = await original<typeof SessionFailoverActions>()
  return {
    ...actions,
    writeFailoverNote: async (
      _host: unknown,
      sessionId: string,
      id: string,
      text: string,
      tone: string
    ) => {
      ownerNotes.notes.push({ sessionId, id, text, tone })
    }
  }
})
// The process ledger runs on a clock each test moves past every cooldown, so no test remembers
// another test's failures.
vi.mock('../../providers/failover/provider-limit-ledger', async (original) => {
  const ledger = await original<typeof LedgerModule>()
  return { ...ledger, providerLimitLedger: new ledger.ProviderLimitLedger(() => ledgerClock.now) }
})

beforeEach(() => {
  ledgerClock.now += 24 * 60 * 60_000
  ownerNotes.notes.length = 0
})

type SentReply = { body: string; metadata?: Record<string, unknown> }

type SharedTurnScenario = {
  requester: 'owner' | 'peer'
  menu: string[]
  rateLimits: RateLimitState
  runTurn: (agent: string) => Promise<{ replyText: string }>
  /** A canonical host restricts even the owner's turn to the conversation's sandbox. */
  canonicalBotHost?: boolean
}

function reading(provider: 'claude' | 'codex' | 'gemini', usedPercent: number): ProviderRateLimits {
  return {
    provider,
    status: 'ok',
    session: { usedPercent, windowMinutes: 300, resetsAt: FAR_FUTURE, resetDescription: null },
    weekly: null,
    updatedAt: NOW,
    error: null
  }
}

function spentQuota(): Error {
  return new BotTurnFailureError({
    kind: 'usageLimitReached',
    detail: "You've hit your weekly limit"
  })
}

/** One claimed run through the desktop runner, with the injected adapter standing in for the agent. */
async function runSharedTurn(scenario: SharedTurnScenario) {
  menuMock.rows = scenario.menu.map((agent) => ({ kind: 'chat', agent }))
  const { chat } = makeFakeChat()
  const bot = makeTestBot({
    id: BOT_ID,
    agent: 'claude',
    launch: { model: 'fixture-home-model' },
    chatSessionId: HOME_SESSION_ID
  })
  let savedBot = bot
  const runtime = {
    requireStore: () => ({ getSettings: () => ({ autoSwitchProviderOnLimit: true }) }),
    // The menu establishes installation. A successful usage reading establishes sign-in.
    getUsageRateLimits: () => ({ getState: async () => scenario.rateLimits }),
    bots: {
      update: async () => {
        savedBot = { ...bot, agent: 'codex' }
        return savedBot
      }
    }
  }
  const ownerRun = makeClaimedRun()
  const claimed: ClaimedAgentRunSnapshot =
    scenario.requester === 'owner'
      ? ownerRun
      : {
          ...ownerRun,
          requester_account_id: PEER_ID,
          frozen_identity: {
            ...ownerRun.frozen_identity,
            requester_account_id: PEER_ID,
            requester_display_name: 'Bob',
            is_owner_request: false
          }
        }
  const sent: SentReply[] = []
  const chatClient = {
    listPendingAgentRuns: async () => [{ ...claimed, state: 'queued' }],
    claimAgentRun: async () => claimed,
    heartbeatAgentRun: async () => null,
    completeAgentRun: async () => claimed,
    sendMessage: async (_auth: unknown, args: SentReply) => {
      sent.push({ body: args.body, metadata: args.metadata })
      return {}
    }
  }
  const attempts: string[] = []
  const handle = createDesktopSharedGroupBotRunner({
    chat,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake implements the client's routes exercised by this runner.
    chatClient: chatClient as unknown as ChatSyncClient,
    withAuth,
    listBots: () => [savedBot],
    canonicalBotHost: scenario.canonicalBotHost ?? true,
    resolveAccountName: (accountId) => (accountId === PEER_ID ? 'Bob' : null),
    trustStore: createInMemoryNonOwnerTrustStore({ [BOT_ID]: [PEER_ID] }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the injected adapter owns execution, and the fake supplies the settings read by failover.
    getRuntime: () => runtime as unknown as KnotportRuntimeService,
    runtimeAdapter: {
      runTurn: async ({ bot: effectiveBot, sessionId }) => {
        expect(sessionId).not.toBe(HOME_SESSION_ID)
        attempts.push(effectiveBot.agent)
        return scenario.runTurn(effectiveBot.agent)
      },
      stopSession: async () => {},
      botItems: {
        async add() {
          return { uid: 'fixture-item', eventId: null }
        },
        async set(uid) {
          return { uid, eventId: null }
        },
        async close(uid) {
          return { uid, eventId: null }
        }
      }
    },
    onError: () => {}
  })
  try {
    await handle.onSignedIn()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
  } finally {
    handle.dispose()
  }
  return { attempts, sent, savedBot: () => savedBot }
}

describe('failover in a shared conversation', () => {
  it('a scoped social turn fails over without modifying the Bot, stopping its Home Chat, or telling the conversation', async () => {
    const { attempts, sent, savedBot } = await runSharedTurn({
      requester: 'owner',
      menu: ['codex'],
      rateLimits: createEmptyRateLimitState({ codex: reading('codex', 10) }),
      runTurn: async (agent) => {
        if (agent === 'claude') {
          throw spentQuota()
        }
        return { replyText: 'Recovered in this conversation' }
      }
    })
    expect(attempts).toEqual(['claude', 'codex'])
    expect(sent).toEqual([
      { body: 'Recovered in this conversation', metadata: { answers_message_id: MSG_ID } }
    ])
    expect(JSON.stringify(sent)).not.toMatch(/provider_failover_notice|Switched to|usage limit/i)
    expect(savedBot()).toMatchObject({
      agent: 'claude',
      launch: { model: 'fixture-home-model' },
      chatSessionId: HOME_SESSION_ID
    })
    // The owner alone reads where and why, in the bot's Home chat on this device.
    await vi.waitFor(() => expect(ownerNotes.notes).toHaveLength(1))
    expect(ownerNotes.notes[0]).toEqual({
      sessionId: HOME_SESSION_ID,
      id: expect.stringMatching(/^shared-provider-failover:/),
      text: 'Switched to Codex (Claude reached its usage limit) in a direct message.',
      tone: 'notice'
    })
  })

  it('tells a member only that no reply came, and tells the owner why in the Home chat', async () => {
    const { attempts, sent } = await runSharedTurn({
      requester: 'peer',
      menu: ['codex'],
      rateLimits: createEmptyRateLimitState({ codex: reading('codex', 10) }),
      runTurn: async (agent) => {
        throw new BotTurnFailureError({
          kind: 'notSignedIn',
          detail: `${agent} is not signed in. Run login first.`
        })
      }
    })
    expect(attempts).toEqual(['claude', 'codex'])
    expect(sent).toEqual([
      { body: MEMBER_BOT_FAILURE_REPLY, metadata: { answers_message_id: MSG_ID, error: true } }
    ])
    expect(sent[0]?.body).not.toMatch(/sign|login|quota|limit|claude|codex|provider/i)
    // The owner reads the move and then the failure, both in the Home chat on this device.
    await vi.waitFor(() => expect(ownerNotes.notes).toHaveLength(2))
    expect(ownerNotes.notes).toEqual([
      {
        sessionId: HOME_SESSION_ID,
        id: expect.stringMatching(/^shared-provider-failover:/),
        text: 'Switched to Codex (Claude needs to be signed in again) in a direct message.',
        tone: 'notice'
      },
      {
        sessionId: HOME_SESSION_ID,
        id: expect.stringMatching(/^shared-turn-failed:/),
        text: 'Could not reply in a direct message: the model provider needs to be signed in again. The requester saw only that no reply came.',
        tone: 'warning'
      }
    ])
  })

  it('moves a confined turn only to an agent that enforces its confinement, while an owner turn takes the healthiest', async () => {
    // Gemini has the most headroom but cannot enforce confinement; Codex can.
    const menu = ['claude', 'gemini', 'codex']
    const healthy = { gemini: reading('gemini', 10), codex: reading('codex', 50) }
    const recover = async (agent: string) => {
      if (agent === 'claude') {
        throw spentQuota()
      }
      return { replyText: `Recovered on ${agent}` }
    }
    const forgetFailures = (): void => {
      ledgerClock.now += 24 * 60 * 60_000
    }

    // The usage reading already shows Claude spent: the turn moves before its first attempt.
    const spent = createEmptyRateLimitState({ ...healthy, claude: reading('claude', 100) })
    const peerPreflight = await runSharedTurn({
      requester: 'peer',
      menu,
      rateLimits: spent,
      runTurn: recover
    })
    expect(peerPreflight.attempts).toEqual(['codex'])
    expect(peerPreflight.sent[0]?.body).toBe('Recovered on codex')
    forgetFailures()
    // On a canonical host the owner's own turn is restricted to the conversation, so it is
    // confined too; only an unrestricted owner turn may take the agent with the most room.
    const ownerRestricted = await runSharedTurn({
      requester: 'owner',
      menu,
      rateLimits: spent,
      runTurn: recover
    })
    expect(ownerRestricted.attempts).toEqual(['codex'])
    forgetFailures()
    const ownerPreflight = await runSharedTurn({
      requester: 'owner',
      menu,
      rateLimits: spent,
      runTurn: recover,
      canonicalBotHost: false
    })
    expect(ownerPreflight.attempts).toEqual(['gemini'])
    forgetFailures()

    // The reading still shows room, and Claude refuses the turn itself: the turn moves after it.
    const fresh = createEmptyRateLimitState({ ...healthy, claude: reading('claude', 10) })
    const peerReactive = await runSharedTurn({
      requester: 'peer',
      menu,
      rateLimits: fresh,
      runTurn: recover
    })
    expect(peerReactive.attempts).toEqual(['claude', 'codex'])
    forgetFailures()
    const ownerReactive = await runSharedTurn({
      requester: 'owner',
      menu,
      rateLimits: fresh,
      runTurn: recover,
      canonicalBotHost: false
    })
    expect(ownerReactive.attempts).toEqual(['claude', 'gemini'])
  })

  it('names the conversation for the owner only when it can be shown', () => {
    expect(sharedConversationWords('direct', 'Bob')).toBe('the direct message with Bob')
    expect(sharedConversationWords('direct', 'Direct message')).toBe('a direct message')
    expect(sharedConversationWords('direct', undefined)).toBe('a direct message')
    expect(sharedConversationWords('group', 'Design')).toBe('the group chat "Design"')
    expect(sharedConversationWords('group', '  ')).toBe('a group chat')
    expect(sharedConversationWords(undefined, 'Design')).toBe('a shared conversation')
  })
})

describe('formatSanitizedBotFailureReply', () => {
  it('gives a member one sentence that names nothing, and the owner the cause', () => {
    const failures: [unknown, string][] = [
      [
        new BotTurnFailureError({
          kind: 'usageLimitReached',
          detail: "You've hit your weekly limit"
        }),
        "I couldn't reply right now because my model provider reached its usage limit."
      ],
      [
        new Error('429 Too Many Requests'),
        "I couldn't reply right now because my model provider is rate limiting requests. Please try again in a few minutes."
      ],
      [
        new BotTurnFailureError({ kind: 'notSignedIn', detail: 'Claude is not signed in' }),
        "I couldn't reply right now because my model provider needs to be signed in again."
      ],
      [
        new BotTurnFailureError({ kind: 'cliMissing', detail: 'spawn codex ENOENT' }),
        "I couldn't start my model provider right now. Please check my Bot settings."
      ],
      [
        new Error('fetch failed'),
        "I couldn't reply right now because my model provider was unavailable. Please try again."
      ],
      [
        new Error('structured session unavailable'),
        "I couldn't start my runtime session right now. Please try again."
      ],
      [
        new Error('something else entirely'),
        "I couldn't complete this reply right now. Please check my Bot settings or try again."
      ]
    ]
    for (const [failure, ownerReply] of failures) {
      expect(formatSanitizedBotFailureReply(failure)).toBe(MEMBER_BOT_FAILURE_REPLY)
      expect(formatSanitizedBotFailureReply(failure, 'member')).toBe(MEMBER_BOT_FAILURE_REPLY)
      expect(formatSanitizedBotFailureReply(failure, 'owner')).toBe(ownerReply)
    }
    expect(MEMBER_BOT_FAILURE_REPLY).not.toMatch(
      /claude|codex|quota|limit|sign|429|ENOENT|unavailable|provider/i
    )
    // The confinement refusal is written for the requester on purpose: it names only the bot's
    // own primary agent, which the directory already shows.
    const refusal = new UnsupportedConfinedBotAgentError('gemini')
    expect(formatSanitizedBotFailureReply(refusal)).toBe(refusal.userMessage)
    expect(formatSanitizedBotFailureReply(refusal, 'owner')).toBe(refusal.userMessage)
  })
})
