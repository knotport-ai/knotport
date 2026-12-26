import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ArtifactSharingDisabledError } from '../../../../../shared/artifacts/artifact-sharing-gate'
import type { RpcContext } from '../../core'

const teamBlocked = vi.hoisted(() => ({ value: false }))
vi.mock('../../../../knotport-profiles/cloud-auth/active-team-capabilities', () => ({
  isTeamFeatureBlocked: () => teamBlocked.value
}))

import {
  assertOwnerCheckoutDecisionCaller,
  CHECKOUT_DECISION_OWNER_ONLY,
  enforceNetworkSharingPolicy,
  NETWORK_SHARING_TEAM_BLOCKED
} from './ucp-caller-gates'

function contextOf(extra: Record<string, unknown>, sharingEnabled = false): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these gates read only runtime.requireStore and caller from the context.
  return {
    runtime: {
      requireStore: () => ({ getSettings: () => ({ artifactSharingEnabled: sharingEnabled }) })
    },
    ...extra
  } as unknown as RpcContext
}

const agentSession = {
  kind: 'agent-session',
  principalKind: 'bot',
  botId: 'bot-1',
  sessionId: 'sess-1',
  actsFor: 'owner',
  tainted: false
}

beforeEach(() => {
  teamBlocked.value = false
})

describe('assertOwnerCheckoutDecisionCaller', () => {
  it('lets the owner decide from the Knotport window or their own phone', () => {
    expect(() =>
      assertOwnerCheckoutDecisionCaller(contextOf({ caller: { kind: 'desktop' } }))
    ).not.toThrow()
    expect(() =>
      assertOwnerCheckoutDecisionCaller(
        contextOf({ caller: { kind: 'paired-device', deviceId: 'phone-1' } })
      )
    ).not.toThrow()
  })

  it.each([
    ['a Bot session', { caller: agentSession }],
    ['the knotport CLI', { caller: { kind: 'local-cli' } }],
    ['a hub client', { caller: { kind: 'mcp-hub', clientId: 'c1' } }],
    [
      'an approved write',
      { caller: { kind: 'approved-write', requestId: 'r', digest: 'd', principalKey: 'p' } }
    ],
    [
      'the CLI over a phone pairing',
      { caller: { kind: 'paired-device', deviceId: 'p', agent: true } }
    ],
    ['a plugin', { caller: { kind: 'desktop' }, plugin: { id: 'plugin-1' } }],
    [
      'an agent principal on the window channel',
      { caller: { kind: 'desktop' }, agentPrincipal: { botId: 'bot-1', sessionId: 's' } }
    ],
    ['the agent broker channel', { caller: { kind: 'desktop' }, agentBrokerChannel: true }],
    ['a teammate share', { caller: { kind: 'desktop' }, callerScope: { kind: 'teammate' } }],
    ['an unknown caller', {}]
  ])('refuses %s', (_label, extra) => {
    expect(() => assertOwnerCheckoutDecisionCaller(contextOf(extra))).toThrow(
      CHECKOUT_DECISION_OWNER_ONLY
    )
  })
})

describe('enforceNetworkSharingPolicy', () => {
  it('allows only private while the team blocks sharing', () => {
    teamBlocked.value = true
    const owner = contextOf({ caller: { kind: 'desktop' } }, true)
    for (const visibility of ['unlisted_link', 'group', 'public_discoverable'] as const) {
      expect(() => enforceNetworkSharingPolicy(owner, visibility)).toThrow(
        NETWORK_SHARING_TEAM_BLOCKED
      )
    }
    expect(() => enforceNetworkSharingPolicy(owner, 'private')).not.toThrow()
    expect(() => enforceNetworkSharingPolicy(owner, undefined)).not.toThrow()
  })

  it('takes the owner choosing Public in the window as the decision', () => {
    const owner = contextOf({ caller: { kind: 'desktop' } }, false)
    expect(() => enforceNetworkSharingPolicy(owner, 'public_discoverable')).not.toThrow()
  })

  it('needs the device sharing switch before an agent makes anything public', () => {
    for (const caller of [
      agentSession,
      { kind: 'local-cli' },
      { kind: 'mcp-hub', clientId: 'c' }
    ]) {
      expect(() =>
        enforceNetworkSharingPolicy(contextOf({ caller }, false), 'public_discoverable')
      ).toThrow(ArtifactSharingDisabledError)
      expect(() =>
        enforceNetworkSharingPolicy(contextOf({ caller }, true), 'public_discoverable')
      ).not.toThrow()
      expect(() =>
        enforceNetworkSharingPolicy(contextOf({ caller }, false), 'unlisted_link')
      ).not.toThrow()
    }
  })

  it('fails closed when the settings store is missing', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these gates read only runtime.requireStore and caller from the context.
    const context = {
      runtime: {
        requireStore: () => {
          throw new Error('no store')
        }
      },
      caller: { kind: 'local-cli' }
    } as unknown as RpcContext
    expect(() => enforceNetworkSharingPolicy(context, 'public_discoverable')).toThrow(
      ArtifactSharingDisabledError
    )
  })
})
