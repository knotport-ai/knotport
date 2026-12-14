import { expect, it } from 'vitest'
import { GatewayAggregation } from './gateway-aggregation'
import type { GatewayProbe } from './gateway-network-v1'
import type { GatewaySnapshot } from './gateway-v1'

const now = 1_800_000_000_000
const mac = '00000000-0000-4000-8000-000000000001'
const cloud = '00000000-0000-4000-8000-000000000002'
const thirdParty = '00000000-0000-4000-8000-000000000003'

function probe(gatewayId: string, gatewayKind: GatewayProbe['gatewayKind']): GatewayProbe {
  return {
    schemaVersion: 1,
    gatewayId,
    gatewayKind,
    displayName: gatewayKind === 'mac' ? 'Mac A' : 'Fixture cloud',
    leaseExpiresAt: now + 45_000,
    authorityEpoch: 1,
    grantId: thirdParty,
    encryptionKey: `enc-${gatewayId}`,
    alertSigningKey: `sign-${gatewayId}`
  }
}

function snapshot(sourceGatewayId: string): GatewaySnapshot {
  return {
    cursor: { schemaVersion: 1, sourceGatewayId, sequence: 3 },
    authorityEpoch: 1,
    records: [
      {
        kind: 'task',
        revision: 3,
        task: { id: 'same-task-id', title: 'Fixture', status: 'running', createdAt: now }
      }
    ]
  }
}

it.each([
  [false, false, false],
  [false, false, true],
  [false, true, false],
  [false, true, true],
  [true, false, false],
  [true, false, true],
  [true, true, false],
  [true, true, true]
])(
  'lists each independent authority with cloud=%s, Mac online=%s, phone online=%s',
  (hasCloud, macOnline, phoneOnline) => {
    const model = new GatewayAggregation()
    model.observeProbe(probe(mac, 'mac'))
    model.snapshot(snapshot(mac))
    model.observeProbe(probe(thirdParty, undefined))
    model.snapshot(snapshot(thirdParty))
    if (hasCloud) {
      model.observeProbe(probe(cloud, 'cloud'))
      model.snapshot(snapshot(cloud))
    }
    if (!macOnline) {
      model.disconnect(mac)
    }
    const views = model.list(phoneOnline ? now : now + 45_000)
    const byId = new Map(views.map((view) => [view.gatewayId, view]))
    expect(byId.get(mac)).toMatchObject({
      displayName: 'Mac A',
      reachable: macOnline && phoneOnline,
      records: [{ task: { id: 'same-task-id' } }]
    })
    expect(byId.get(thirdParty)?.reachable).toBe(phoneOnline)
    expect(byId.get(cloud)?.reachable).toBe(hasCloud ? phoneOnline : undefined)
  }
)

it('converges duplicate route events and cursor gaps without presenting replayed alerts', () => {
  const model = new GatewayAggregation()
  model.observeProbe(probe(mac, 'mac'))
  model.snapshot(snapshot(mac))
  const eventId = '00000000-0000-4000-8000-000000000004'
  const delivery = {
    schemaVersion: 1 as const,
    sourceGatewayId: mac,
    sequence: 4,
    authorityEpoch: 1,
    eventId,
    change: { type: 'remove' as const, kind: 'task' as const, id: 'same-task-id' }
  }
  expect(model.apply({ ...delivery, sequence: 5 })).toMatchObject({
    status: 'replay-required',
    after: { sequence: 3 }
  })
  expect(model.apply(delivery)).toEqual({ status: 'applied' })
  expect(model.apply(delivery)).toEqual({ status: 'duplicate' })
  expect(model.list(now)[0]?.records).toEqual([])
  const candidate = { eventId, freshUntil: now + 1_000 }
  expect(model.present(candidate, now)).toBe(true)
  const resumed = new GatewayAggregation(model.alertFrontier(now))
  expect(resumed.present(candidate, now)).toBe(false)
  expect(new GatewayAggregation().present(candidate, now + 1_000)).toBe(false)
  model.revoke(mac)
  expect(model.list(now)).toEqual([])
})
