import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import {
  DEFAULT_CHIEF_OF_STAFF_CONFIG,
  evaluateChiefOfStaffAuthorization
} from '../../../../shared/bots/chief-of-staff-policy'
import type { SessionCapabilityTokenPayload } from '../../../security/session-capability-token'
import {
  buildCosTrustContext,
  resolveCosBotId,
  type CosTrustRpcContext
} from './chief-of-staff-caller'

function makeBot(overrides: Partial<Bot> & { id: string; name: string }): Bot {
  return {
    hostId: 'local',
    folder: overrides.name.toLowerCase(),
    folderWorkspaceId: `fw-${overrides.id}`,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `session-${overrides.id}`,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

function makePrincipal(
  overrides: Partial<SessionCapabilityTokenPayload> & { botId: string; sessionId: string }
): SessionCapabilityTokenPayload {
  return {
    principalKind: 'bot',
    actsFor: 'owner',
    tainted: false,
    issuedAt: 1_000,
    expiresAt: 100_000,
    tokenId: 'tok-1',
    gen: 0,
    ...overrides
  }
}

function makeRuntime(bots: Bot[], externalSessionIds: string[] = []) {
  return {
    bots: {
      assertEnabled: () => {},
      enabled: () => true,
      list: () => bots
    },
    listFolderWorkspaces: () =>
      externalSessionIds.length > 0
        ? [{ externalConversations: externalSessionIds.map((sessionId) => ({ sessionId })) }]
        : []
  } as unknown as CosTrustRpcContext['runtime']
}

describe('chief-of-staff RPC caller security boundary', () => {
  const tomorrow = makeBot({
    id: 'cos-1',
    name: 'Tomorrow',
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
  })
  const workerBot = makeBot({ id: 'bot-dev', name: 'DevBot' })
  const runtime = makeRuntime([tomorrow, workerBot], ['session-external'])

  it('rejects agent broker callers without a verified session capability token', () => {
    const ctx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      caller: {
        kind: 'agent-session',
        principalKind: 'bot',
        botId: tomorrow.id,
        sessionId: 's1',
        actsFor: 'owner',
        tainted: false
      }
    }
    expect(() => resolveCosBotId({}, ctx)).toThrow(/UNAUTHORIZED_AGENT_CALLER/)
    expect(buildCosTrustContext(ctx).isOwner).toBe(false)
  })

  it('binds agent callers strictly to their capability token botId and blocks cross-bot spoofing', () => {
    const devPrincipal = makePrincipal({ botId: workerBot.id, sessionId: 'session-bot-dev' })
    const devCtx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      agentPrincipal: devPrincipal
    }

    // Without --cos-bot, resolves to DevBot itself (not Tomorrow), so authorization denies it.
    expect(resolveCosBotId({}, devCtx)).toBe(workerBot.id)
    expect(
      evaluateChiefOfStaffAuthorization({
        bot: workerBot,
        trustContext: buildCosTrustContext(devCtx),
        scope: 'bots'
      })
    ).toEqual({ allowed: false, reason: 'chief_of_staff_disabled' })

    // Spoofing --cos-bot Tomorrow or another callerSessionId is blocked.
    expect(() => resolveCosBotId({ botId: 'Tomorrow' }, devCtx)).toThrow(
      /FORBIDDEN_CROSS_BOT_IMPERSONATION/
    )
    expect(() => resolveCosBotId({ callerSessionId: 'session-cos-1' }, devCtx)).toThrow(
      /FORBIDDEN_CROSS_BOT_IMPERSONATION/
    )
  })

  it('allows owner-trusted untainted Chief-of-Staff principal and denies non-owner or tainted principals', () => {
    const ownerCosCtx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      agentPrincipal: makePrincipal({
        botId: tomorrow.id,
        sessionId: 'session-cos-1',
        actsFor: 'owner',
        tainted: false
      })
    }
    expect(resolveCosBotId({ botId: 'Tomorrow' }, ownerCosCtx)).toBe(tomorrow.id)
    expect(
      evaluateChiefOfStaffAuthorization({
        bot: tomorrow,
        trustContext: buildCosTrustContext(ownerCosCtx),
        scope: 'bots'
      })
    ).toEqual({ allowed: true })

    const nonOwnerCtx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      agentPrincipal: makePrincipal({
        botId: tomorrow.id,
        sessionId: 'session-cos-1',
        actsFor: 'non_owner',
        tainted: false
      })
    }
    expect(
      evaluateChiefOfStaffAuthorization({
        bot: tomorrow,
        trustContext: buildCosTrustContext(nonOwnerCtx),
        scope: 'bots'
      })
    ).toEqual({ allowed: false, reason: 'untrusted_caller' })

    const taintedCtx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      agentPrincipal: makePrincipal({
        botId: tomorrow.id,
        sessionId: 'session-cos-1',
        actsFor: 'owner',
        tainted: true
      })
    }
    expect(
      evaluateChiefOfStaffAuthorization({
        bot: tomorrow,
        trustContext: buildCosTrustContext(taintedCtx),
        scope: 'bots'
      })
    ).toEqual({ allowed: false, reason: 'untrusted_caller' })

    const externalThreadCtx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      agentPrincipal: makePrincipal({
        botId: tomorrow.id,
        sessionId: 'session-external',
        actsFor: 'owner',
        tainted: false
      })
    }
    expect(buildCosTrustContext(externalThreadCtx).isOwner).toBe(false)
  })

  it('authorizes Chief-of-Staff RPCs from Tomorrow topic chats as well as its Home Chat', () => {
    const topicSessionId = 'session-cos-topic-2'
    expect(topicSessionId).not.toBe(tomorrow.chatSessionId)
    const topicChatCtx: CosTrustRpcContext = {
      runtime,
      agentBrokerChannel: true,
      agentPrincipal: makePrincipal({
        botId: tomorrow.id,
        sessionId: topicSessionId,
        actsFor: 'owner',
        tainted: false
      })
    }
    expect(resolveCosBotId({ callerSessionId: topicSessionId }, topicChatCtx)).toBe(tomorrow.id)
    expect(
      evaluateChiefOfStaffAuthorization({
        bot: tomorrow,
        trustContext: buildCosTrustContext(topicChatCtx, topicSessionId),
        scope: 'delegate'
      })
    ).toEqual({ allowed: true })
    // Cross-session spoofing from a topic chat token claiming the Home Chat session still fails closed.
    expect(() =>
      resolveCosBotId({ callerSessionId: tomorrow.chatSessionId! }, topicChatCtx)
    ).toThrow(/FORBIDDEN_CROSS_BOT_IMPERSONATION/)
  })
})
