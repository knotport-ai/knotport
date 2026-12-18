import { describe, expect, it, vi } from 'vitest'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import {
  issueSessionCapabilityToken,
  revokeSessionToken
} from '../security/session-capability-token'
import {
  directBrokerRefresh,
  directBrokerRefreshDue,
  brokerLaunchOutgrown,
  directBrokerToolsKey,
  trackDirectBroker
} from './provider-relay-broker-key'
import { acpBrokerRefresh } from '../acp/session/acp-child-relay-open-work'
import type { AcpStructuredChild } from '../acp/session/children/acp-structured-child'
import { acpKeptToolsDiffer, acpLaunchNote } from '../acp/process/acp-kept-launch-permission'
import {
  claudeKeptLaunchOutgrown,
  claudeLaunchToolsKey,
  claudeRelayKeepFor
} from '../claude/relay/claude-relay-kept-mode'
import type { RelayedProviderChild } from './relayed-provider-child'

describe('kept provider broker lifetime', () => {
  const first = { [AGENT_RPC_ENDPOINT_ENV]: 'synthetic-first' }
  const second = { [AGENT_RPC_ENDPOINT_ENV]: 'synthetic-second' }

  it('rotates on host restart even when the endpoint is reused, without changing ordinary launch notes', async () => {
    const key = directBrokerToolsKey('none', first)
    vi.resetModules()
    const fresh = await import('./provider-relay-broker-key')
    expect(fresh.directBrokerToolsKey('none', first)).not.toBe(key)
    expect(fresh.directBrokerToolsKey('none', {})).toBe('none')
    expect(fresh.directBrokerToolsKey('none', undefined)).toBe('none')
    expect(fresh.directBrokerToolsKey('', first)).toBe('')
  })

  it('tracks only a verified matching deadline and refreshes restored pooled leases immediately at idle', () => {
    const { token, payload } = issueSessionCapabilityToken({
      botId: 'bot',
      sessionId: 'chat',
      principalKind: 'bot',
      actsFor: 'owner'
    })
    const launch = { [AGENT_CAPABILITY_TOKEN_ENV]: token }
    const restored = { close: async () => true }
    trackDirectBroker(restored, 'chat', true, launch)
    expect(directBrokerRefreshDue(restored)).toBe(true)
    const fresh = { close: async () => true }
    trackDirectBroker(fresh, 'chat', false, {}, launch)
    expect(directBrokerRefreshDue(fresh, payload.expiresAt - 1)).toBe(false)
    expect(directBrokerRefreshDue(fresh, payload.expiresAt)).toBe(true)
    const sameProcess = { close: async () => true }
    const later = issueSessionCapabilityToken({ ...payload, ttlMs: 24 * 60 * 60 * 1000 })
    trackDirectBroker(sameProcess, 'chat', true, { [AGENT_CAPABILITY_TOKEN_ENV]: later.token })
    expect(directBrokerRefreshDue(sameProcess, payload.expiresAt - 1)).toBe(false)
    expect(directBrokerRefreshDue(sameProcess, payload.expiresAt)).toBe(true)
    const invalid = { close: async () => true }
    trackDirectBroker(invalid, 'chat', true, first)
    trackDirectBroker(invalid, 'other', true, launch)
    revokeSessionToken(payload.tokenId)
    trackDirectBroker(invalid, 'chat', false, launch)
    expect(directBrokerRefreshDue(invalid, payload.expiresAt)).toBe(false)
    expect(directBrokerRefresh(invalid)).toBe('reconnect')
  })

  it('holds a new turn until replay is durable when expiry alone requires replacement', async () => {
    const { token, payload } = issueSessionCapabilityToken({
      botId: 'bot',
      sessionId: 'late',
      principalKind: 'bot',
      actsFor: 'owner'
    })
    const connection = { close: async () => true }
    trackDirectBroker(connection, 'late', false, { [AGENT_CAPABILITY_TOKEN_ENV]: token })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(payload.expiresAt)
    try {
      const pending = vi.fn(async () => false)
      expect(await brokerLaunchOutgrown(connection, false, async () => true, pending)).toBe(false)
      expect(pending).not.toHaveBeenCalled()
      expect(await brokerLaunchOutgrown(connection, false, async () => false, pending)).toBe(
        'pending'
      )
      expect(
        await brokerLaunchOutgrown(
          connection,
          false,
          async () => false,
          async () => undefined
        )
      ).toBe(true)
    } finally {
      clock.mockRestore()
    }
  })

  it('requires a controlled reconnect for a stale OMP session and replacement for other dedicated agents', () => {
    const { token } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot',
      sessionId: 'omp-chat',
      actsFor: 'owner'
    })
    const connection = { close: async () => true }
    const env = { ...first, [AGENT_CAPABILITY_TOKEN_ENV]: token }
    trackDirectBroker(connection, 'omp-chat', false, env)
    expect(directBrokerRefresh(connection)).toBeUndefined()
    const restored = { close: async () => true }
    trackDirectBroker(restored, 'omp-chat', true, { ...env, ...second })
    const session = (agent: string) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only readiness, agent and connection identity are inspected.
      return {
        spec: { agent },
        lane: {},
        turns: {},
        connection: restored
      } as unknown as AcpStructuredChild
    }
    expect(acpBrokerRefresh(session('omp'))).toBe('reconnect')
    expect(acpBrokerRefresh(session('grok'))).toBe('replace')
    expect(acpBrokerRefresh(undefined)).toBeUndefined()
  })

  it('keeps the existing ACP permission note and detects a stale broker even without MCP tools', () => {
    const key = directBrokerToolsKey('none', first)
    const note = acpLaunchNote(false, key)
    expect(note.startsWith('ask tools=')).toBe(true)
    expect(acpKeptToolsDiffer(note, key)).toBe(false)
    expect(acpKeptToolsDiffer(note, directBrokerToolsKey('none', second))).toBe(true)
  })

  it('refreshes a kept Claude process after rotation only once its pending work finishes', async () => {
    const key = await claudeLaunchToolsKey(undefined, first)
    const note = claudeRelayKeepFor([], key).note
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the kept mode check reads only the launch note and acknowledgement.
    const child = {
      attachResult: { launchNote: note },
      replayAcked: () => true
    } as unknown as RelayedProviderChild
    const same = await claudeKeptLaunchOutgrown(child, {}, undefined, first)
    expect(await same(false, async () => false)).toBeUndefined()
    const rotated = await claudeKeptLaunchOutgrown(child, {}, undefined, second)
    expect(await rotated(false, async () => true)).toBe(false)
    expect(await rotated(false, async () => false)).toBe(true)
  })
})
