import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { ConversationChat } from '../../external-conversations/external-conversation-chat'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { Bot } from '../../../shared/bot-types'
import { makeTestBot } from '../bot.test-fixture'
import {
  ensureSharedBotTurnSession,
  resolveEffectiveSharedBotSessionId,
  resolveOpenAiDotsSharedTurnLaunchOptions
} from './desktop-bot-shared-turn'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'

const mocks = vi.hoisted(() => {
  const host: { provider: string | null; options?: Record<string, string> } = { provider: null }
  return {
    host,
    startBotSession: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'started'),
    switchInPlace: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
    rename: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined)
  }
})
vi.mock('../bot-chat-session', () => ({ startBotSession: mocks.startBotSession }))
vi.mock('../bot-provider-failover', () => ({
  switchBotSessionProviderInPlace: mocks.switchInPlace
}))
vi.mock('../bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        getRecord: (id: string) =>
          mocks.host.provider
            ? {
                sessionId: id,
                provider: mocks.host.provider,
                conversationName: 'Bob',
                options: mocks.host.options
              }
            : null
      }
    },
    setUserConversationName: mocks.rename
  })
}))

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const BOT_ID = BotIdSchema.parse('bot_research')
const BASE_SESSION_ID = 'bot-group-member-base'

function frozen(requester: 'owner' | 'peer'): AgentRunFrozenIdentity {
  return {
    conversation_id: CONV_ID,
    trigger_message_id: MSG_ID,
    trigger_message_sequence: 2,
    bot_id: BOT_ID,
    owner_account_id: OWNER_ID,
    requester_account_id: requester === 'owner' ? OWNER_ID : PEER_ID,
    requester_display_name: requester === 'owner' ? 'Owner' : 'Bob',
    is_owner_request: requester === 'owner',
    is_requester_owner_contact: true,
    trigger_kind: 'mention',
    joined_in: false
  }
}

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

beforeEach(() => {
  mocks.host.provider = null
  mocks.host.options = undefined
  mocks.startBotSession.mockClear()
  mocks.switchInPlace.mockClear()
  mocks.rename.mockClear()
})

function policyFor(requester: 'owner' | 'peer'): ExecuteBotTurnInput['policy'] {
  const sandboxRoot = mkdtempSync(join(tmpdir(), 'knotport-shared-turn-'))
  tempRoots.push(sandboxRoot)
  return resolveTurnToolPolicy(frozen(requester), { sandboxRoot, ownerCwd: sandboxRoot })
}

function turnInput(
  agent: 'claude' | 'codex',
  policy: ExecuteBotTurnInput['policy'],
  launch?: Bot['launch']
): ExecuteBotTurnInput {
  return {
    bot: makeTestBot({ id: BOT_ID, agent, ...(launch ? { launch } : {}) }),
    sessionId: BASE_SESSION_ID,
    conversationId: CONV_ID,
    conversationKind: 'direct',
    conversationTitle: 'Bob',
    prompt: 'hello',
    policy,
    signal: new AbortController().signal,
    callbacks: {
      onStepEvent: () => {},
      onNeedsOwnerApproval: async () => {},
      onWaiting: async () => {},
      onResumedWorking: async () => {}
    }
  }
}

function fakeRuntime() {
  const runtime = {
    setSessionConfinementPolicy: vi.fn(),
    setOpenAiDotsSessionLaunchOptions: vi.fn(),
    getOrchestrationDb: () => ({ recordBotConversationActsFor: vi.fn() })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the session helper reads only the members supplied here; the start itself is mocked.
  const service = runtime as unknown as KnotportRuntimeService
  return { runtime, service }
}

function chatWith(conversationExists: boolean): Pick<ConversationChat, 'deps'> {
  const chat = {
    deps: {
      store: { getConversation: () => (conversationExists ? { sessionId: BASE_SESSION_ID } : null) }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the session helper reads only the conversation lookup from the chat.
  return chat as unknown as Pick<ConversationChat, 'deps'>
}

async function ensureFor(
  service: KnotportRuntimeService,
  chat: Pick<ConversationChat, 'deps'>,
  input: ExecuteBotTurnInput
) {
  const dotLaunch = resolveOpenAiDotsSharedTurnLaunchOptions(
    input.sessionId,
    input.bot,
    input.policy
  )
  await ensureSharedBotTurnSession({
    runtime: service,
    chat,
    input,
    effectiveSessionId: dotLaunch.sessionId,
    dotLaunch
  })
  return dotLaunch
}

describe('ensureSharedBotTurnSession', () => {
  it('starts a missing session scoped to the turn, so the start never re-decides the provider or rewrites the bot', async () => {
    const { runtime, service } = fakeRuntime()
    const owner = turnInput('claude', policyFor('owner'))
    await ensureFor(service, chatWith(false), owner)
    expect(mocks.startBotSession).toHaveBeenCalledTimes(1)
    expect(mocks.startBotSession.mock.calls[0]?.[1]).toBe(owner.bot)
    expect(mocks.startBotSession.mock.calls[0]?.[2]).toEqual({
      sessionId: BASE_SESSION_ID,
      background: true,
      scoped: true,
      actsFor: { actsFor: [...owner.policy.actsFor] },
      confined: false,
      openAiDotsLaunch: { confined: false, attachKnotportMcp: false },
      userConversationName: 'Bob'
    })
    expect(runtime.setSessionConfinementPolicy).not.toHaveBeenCalled()

    const peer = turnInput('claude', policyFor('peer'))
    const peerLaunch = await ensureFor(service, chatWith(false), peer)
    expect(runtime.setSessionConfinementPolicy).toHaveBeenCalledWith(
      peerLaunch.sessionId,
      peer.policy
    )
    expect(mocks.startBotSession.mock.calls[1]?.[2]).toMatchObject({
      sessionId: peerLaunch.sessionId,
      background: true,
      scoped: true,
      confined: true,
      turnPolicy: peer.policy
    })
    expect(mocks.switchInPlace).not.toHaveBeenCalled()
  })

  it("never moves a confined session to another agent in place; an owner's session still switches", async () => {
    mocks.host.provider = 'claude'
    const { runtime, service } = fakeRuntime()
    const peer = turnInput('codex', policyFor('peer'))
    await expect(ensureFor(service, chatWith(true), peer)).rejects.toThrow(
      /never switches a session's provider in place/
    )
    expect(mocks.switchInPlace).not.toHaveBeenCalled()
    expect(mocks.startBotSession).not.toHaveBeenCalled()

    const owner = turnInput('codex', policyFor('owner'))
    await ensureFor(service, chatWith(true), owner)
    expect(mocks.switchInPlace).toHaveBeenCalledTimes(1)
    expect(mocks.switchInPlace.mock.calls[0]?.[2]).toMatchObject({
      botId: BOT_ID,
      sessionId: BASE_SESSION_ID,
      fromAgent: 'claude',
      targetAgent: 'codex',
      whenBusy: 'stop'
    })
    expect(runtime.setOpenAiDotsSessionLaunchOptions).toHaveBeenCalledWith(BASE_SESSION_ID, {
      confined: false,
      attachKnotportMcp: false
    })
  })

  it("carries the turn's model and effort onto a session that moves to another agent", async () => {
    mocks.host.provider = 'claude'
    const { service } = fakeRuntime()
    const owner = turnInput('codex', policyFor('owner'), {
      model: 'gpt-fallback',
      options: { effort: 'high' }
    })
    await ensureFor(service, chatWith(true), owner)
    expect(mocks.switchInPlace).toHaveBeenCalledTimes(1)
    expect(mocks.switchInPlace.mock.calls[0]?.[2]).toMatchObject({
      fromAgent: 'claude',
      targetAgent: 'codex',
      options: { model: 'gpt-fallback', effort: 'high' }
    })
  })

  it('re-applies a newly picked model or effort on the same agent, and leaves a matching session alone', async () => {
    mocks.host.provider = 'codex'
    mocks.host.options = { model: 'gpt-old', effort: 'high' }
    const { service } = fakeRuntime()
    const picked = { model: 'gpt-pinned', options: { effort: 'high' } }
    await ensureFor(service, chatWith(true), turnInput('codex', policyFor('owner'), picked))
    expect(mocks.switchInPlace).toHaveBeenCalledTimes(1)
    expect(mocks.switchInPlace.mock.calls[0]?.[2]).toMatchObject({
      sessionId: BASE_SESSION_ID,
      fromAgent: 'codex',
      targetAgent: 'codex',
      options: { model: 'gpt-pinned', effort: 'high' },
      reapplyOptions: true
    })

    mocks.switchInPlace.mockClear()
    mocks.host.options = { model: 'gpt-pinned', effort: 'high', extra: 'kept' }
    await ensureFor(service, chatWith(true), turnInput('codex', policyFor('owner'), picked))
    // A bot without a picked model or effort never touches the running session's options.
    await ensureFor(service, chatWith(true), turnInput('codex', policyFor('owner')))
    expect(mocks.switchInPlace).not.toHaveBeenCalled()
  })

  it('gives each agent its own confined session for a member, and the owner the shared one', () => {
    const peer = policyFor('peer')
    const owner = policyFor('owner')
    const onClaude = resolveEffectiveSharedBotSessionId(BASE_SESSION_ID, peer, 'claude')
    const onCodex = resolveEffectiveSharedBotSessionId(BASE_SESSION_ID, peer, 'codex')
    expect(onClaude).toMatch(/^bot-group-member-base-confined-[0-9a-f]{12}$/)
    expect(onCodex).toMatch(/^bot-group-member-base-confined-[0-9a-f]{12}$/)
    expect(onClaude).not.toBe(onCodex)
    expect(resolveEffectiveSharedBotSessionId(BASE_SESSION_ID, peer, 'claude')).toBe(onClaude)
    expect(resolveEffectiveSharedBotSessionId(BASE_SESSION_ID, owner, 'claude')).toBe(
      BASE_SESSION_ID
    )
    expect(resolveEffectiveSharedBotSessionId(BASE_SESSION_ID, owner, 'codex')).toBe(
      BASE_SESSION_ID
    )
    expect(
      resolveOpenAiDotsSharedTurnLaunchOptions(
        BASE_SESSION_ID,
        makeTestBot({ agent: 'codex' }),
        peer
      )
    ).toEqual({ sessionId: onCodex, confined: true, attachKnotportMcp: false })
  })

  it('gives each discussion a confined session of its own', () => {
    const sessionFor = (discussionId?: string) =>
      resolveEffectiveSharedBotSessionId(
        BASE_SESSION_ID,
        { ...policyFor('peer'), ...(discussionId ? { discussionId } : {}) },
        'claude'
      )
    const first = sessionFor('d1')
    expect(first).toMatch(/^bot-group-member-base-confined-[0-9a-f]{12}$/)
    expect(sessionFor('d1')).toBe(first)
    expect(new Set([first, sessionFor('d2'), sessionFor()]).size).toBe(3)
  })
})
