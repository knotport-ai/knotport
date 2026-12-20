import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  GATEWAY_ALERT_FRESHNESS_MS,
  GatewaySignedAlertSchema
} from '../../../shared/gateway/gateway-network-v1'
import type { GatewayAttention } from '../../../shared/gateway/gateway-v1'
import { verifyGatewayAlertProof } from '../../../shared/gateway/gateway-alert-proof'
import { gatewayAlertSigner } from './gateway-alert-signature'
import { GatewayShadowStore } from './gateway-shadow-store'

const now = 1_700_000_000_000

it('keeps one signed intent through repair, repeated source signals and restart', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const root = mkdtempSync(join(tmpdir(), 'gateway-alerts-'))
  const path = join(root, 'projection.sqlite')
  let store = new GatewayShadowStore(path, 1, true)
  try {
    const attention = {
      kind: 'information',
      id: 'test-occurrence',
      outcome: 'completed',
      summary: 'Private fixture summary',
      occurredAt: now
    } as const
    const cursor = store.snapshot().cursor
    store.recordInformation(attention, 'owner')
    store.recordInformation(attention, 'owner')
    const first = store.alerts.pending(now, 'owner')
    expect(first).toHaveLength(1)
    const [{ intent }] = first
    expect(store.eventsAfter(cursor)).toMatchObject([{ event: { eventId: intent.eventId } }])
    const secret = new Uint8Array(32).fill(7)
    const signed = GatewaySignedAlertSchema.parse(gatewayAlertSigner(secret).sign(intent))
    expect(signed.intent).toMatchObject({
      installationId: cursor.sourceGatewayId,
      collapseId: intent.eventId,
      alertClass: 'completed',
      freshUntil: now + GATEWAY_ALERT_FRESHNESS_MS
    })
    expect(JSON.stringify(signed)).not.toContain(attention.summary)
    expect(verifyGatewayAlertProof(signed, signed.signingKey)).toBe(true)
    expect(
      verifyGatewayAlertProof(
        {
          ...signed,
          intent: { ...signed.intent, freshUntil: now + GATEWAY_ALERT_FRESHNESS_MS + 1 }
        },
        signed.signingKey
      )
    ).toBe(false)

    store.close()
    store = new GatewayShadowStore(path, 1, true)
    expect(store.alerts.pending(now, 'owner')).toEqual(first)
    expect(gatewayAlertSigner(secret).sign(intent)).toEqual(signed)
    expect(store.alerts.pending(now, 'other')).toEqual([])
    store.alerts.acknowledge(intent.eventId, 'other')
    expect(store.alerts.pending(now, 'owner')).toEqual(first)
    store.alerts.acknowledge(intent.eventId, 'owner')
    store.recordInformation(attention, 'owner')
    expect(store.alerts.pending(now, 'owner')).toEqual([])
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
    vi.useRealTimers()
  }
})

it('keeps resolved, terminal-only and expired decisions out of alert delivery', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const store = new GatewayShadowStore(':memory:', undefined, true)
  try {
    const attention: Extract<GatewayAttention, { kind: 'decision' }> = {
      kind: 'decision',
      decisionType: 'approval',
      id: 'fixture-approval',
      occurredAt: now,
      status: 'open',
      summary: 'Fixture approval',
      sourceRevision: 'open',
      expiresAt: now + 300,
      target: { kind: 'worker', dispatchId: 'dispatch', promptId: 'prompt' }
    }
    store.reconcile('orchestration', [{ kind: 'attention', attention }], 'owner')
    expect(store.alerts.pending(now, 'owner')).toHaveLength(1)
    expect(store.alerts.pending(now + 300, 'owner')).toEqual([])
    store.reconcile('orchestration', [
      { kind: 'attention', attention: { ...attention, id: 'terminal', status: 'unavailable' } },
      { kind: 'attention', attention: { ...attention, id: 'resolved', status: 'resolved' } }
    ])
    expect(store.alerts.pending(now, 'owner')).toEqual([])
  } finally {
    store.close()
    vi.useRealTimers()
  }
})

it('holds legacy alerts with an unknown owner even when another user signs in', () => {
  const store = new GatewayShadowStore(':memory:', undefined, true)
  try {
    const at = Date.now()
    store.recordInformation({
      kind: 'information',
      id: 'unknown',
      outcome: 'completed',
      summary: 'Fixture',
      occurredAt: at
    })
    expect(store.alerts.pending(at, 'A')).toEqual([])
    expect(store.alerts.pending(at, 'B')).toEqual([])
  } finally {
    store.close()
  }
})
