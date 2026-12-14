import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { GATEWAY_ENROLLMENT_LIFETIME_MS } from '../../../shared/gateway/gateway-cloud-v1'
import type { GatewayPendingAlert } from './gateway-alert-outbox'
import { GatewayCloudDelivery } from './gateway-cloud-delivery'
import {
  fakeGatewayAccount,
  FIXTURE_ACCOUNT,
  FIXTURE_CLOCK,
  testGateway
} from './gateway-cloud-delivery.test-fixture'

async function install() {
  let clock = FIXTURE_CLOCK
  const now = () => clock
  const account = fakeGatewayAccount(now)
  const mac = testGateway('Mac A', account, now)
  const cloud = testGateway('Fixture cloud', account, now)
  const owner = mac.enrollment()
  const alternate = cloud.enrollment()
  await owner.registerMac()
  return {
    owner,
    alternate,
    mac,
    cloud,
    account,
    now,
    advance: (ms: number) => {
      clock += ms
    }
  }
}

it('requires a fresh, installation-bound enrollment signed by the pinned owner', async () => {
  const rig = await install()
  const challenge = await rig.alternate.newChallenge()
  const rogue = testGateway('Unrelated gateway', rig.account, rig.now)
  await expect(
    rig.owner.approveCloud({ ...challenge, descriptor: rogue.descriptor })
  ).rejects.toThrow('cannot be approved')
  const approval = await rig.owner.approveCloud(challenge)
  expect(JSON.stringify(approval)).not.toContain('kpg_')
  await expect(
    rig.alternate.activateCloud(
      approval.gatewayId,
      approval.ciphertext,
      rogue.descriptor.alertSigningKey
    )
  ).rejects.toThrow('invalid or expired')
  expect(
    await rig.alternate.activateCloud(
      approval.gatewayId,
      approval.ciphertext,
      rig.mac.descriptor.alertSigningKey
    )
  ).toEqual({
    accountId: FIXTURE_ACCOUNT,
    gatewayId: rig.cloud.descriptor.gatewayId
  })
  await expect(
    rig.alternate.activateCloud(
      approval.gatewayId,
      approval.ciphertext,
      rig.mac.descriptor.alertSigningKey
    )
  ).rejects.toThrow('invalid or expired')
  const restored = rig.cloud.enrollment()
  await restored.ready()
  expect(restored.state?.pin?.peer).toEqual(rig.mac.descriptor)

  const late = await install()
  const expiring = await late.owner.approveCloud(await late.alternate.newChallenge())
  late.advance(GATEWAY_ENROLLMENT_LIFETIME_MS)
  await expect(
    late.alternate.activateCloud(
      expiring.gatewayId,
      expiring.ciphertext,
      late.mac.descriptor.alertSigningKey
    )
  ).rejects.toThrow('invalid or expired')
})

it.each(['mac', 'cloud'] as const)(
  'deduplicates alerts when the %s route records them first, then revokes the cloud independently',
  async (first) => {
    const rig = await install()
    const invitation = await rig.owner.approveCloud(await rig.alternate.newChallenge())
    await rig.alternate.activateCloud(
      invitation.gatewayId,
      invitation.ciphertext,
      rig.mac.descriptor.alertSigningKey
    )
    const macId = rig.mac.descriptor.gatewayId
    const cloudId = rig.cloud.descriptor.gatewayId
    const makeAlert = (installationId: string): GatewayPendingAlert => {
      const eventId = randomUUID()
      return {
        sequence: 1,
        intent: {
          schemaVersion: 1,
          installationId,
          eventId,
          alertClass: 'completed',
          freshUntil: rig.now() + 10_000,
          collapseId: eventId
        }
      }
    }
    const macAlert = makeAlert(macId)
    const cloudAlert = makeAlert(cloudId)
    const macOutbox = [macAlert]
    const cloudOutbox = [cloudAlert]
    const outbox = (entries: GatewayPendingAlert[]) => () => ({
      pending: async () => entries.filter(({ intent }) => intent.freshUntil > rig.now()),
      acknowledge: async (id: string) => {
        const index = entries.findIndex(({ intent }) => intent.eventId === id)
        if (index !== -1) {
          entries.splice(index, 1)
        }
      }
    })
    const shared = {
      client: rig.account.client,
      now: rig.now,
      current: () => true,
      release: async () => ({ status: 'refused' as const }),
      allowAlert: () => true,
      parallel: () => true
    }
    const mac = new GatewayCloudDelivery({
      ...shared,
      enrollment: rig.owner,
      key: rig.mac.key,
      route: () => 'mac-route',
      alerts: outbox(macOutbox)
    })
    const cloud = new GatewayCloudDelivery({
      ...shared,
      enrollment: rig.alternate,
      key: rig.cloud.key,
      route: () => 'cloud-route',
      alerts: outbox(cloudOutbox)
    })
    try {
      if (first === 'cloud') {
        rig.account.unavailableAlertSubmitters.add(macId)
      }
      await mac.drain()
      expect(rig.account.alerts.size).toBe(first === 'mac' ? 1 : 0)
      expect(rig.account.envelopes.size).toBe(1)
      await cloud.drain()
      expect(rig.account.alerts.size).toBe(2)
      if (first === 'cloud') {
        rig.account.unavailableAlertSubmitters.delete(macId)
        await mac.drain()
      }
      const macSubmissions = rig.account.alertSubmissions.filter(({ wire }) =>
        wire.includes(macAlert.intent.eventId)
      )
      expect(macSubmissions.map(({ by }) => by)).toEqual(
        first === 'mac' ? [macId, cloudId] : [macId, cloudId, macId]
      )
      expect(new Set(macSubmissions.map(({ wire }) => wire)).size).toBe(1)
      await cloud.drain()
      expect(rig.account.alertSubmissions).toHaveLength(first === 'mac' ? 3 : 4)
      const expired = makeAlert(macId)
      macOutbox.push(expired)
      rig.advance(10_001)
      await mac.drain()
      expect(rig.account.alerts.has(expired.intent.eventId)).toBe(false)
      await rig.owner.disablePeer(true)
      await cloud.drain()
      expect(rig.alternate.state?.revoked).toBe(true)
      const afterRollback = makeAlert(macId)
      macOutbox.push(afterRollback)
      await mac.drain()
      expect(rig.account.alerts.has(afterRollback.intent.eventId)).toBe(true)
      expect(rig.account.envelopes.size).toBe(1)
    } finally {
      mac.close()
      cloud.close()
    }
  }
)
