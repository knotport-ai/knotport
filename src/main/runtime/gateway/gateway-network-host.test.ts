import { pairedAttachmentGrant } from './gateway-phone-grant'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, expect, it, vi } from 'vitest'
import {
  GATEWAY_LEASE_MS,
  GATEWAY_MAX_HELD_AGE_MS,
  GATEWAY_PHONE_METHODS,
  GatewayProbeSchema,
  type GatewayHeldBody
} from '../../../shared/gateway/gateway-network-v1'
import type { GatewayCommand } from '../../../shared/gateway/gateway-v1'
import {
  gatewayHeldDedupId,
  sealGatewayHeldCommand
} from '../../../shared/gateway/gateway-held-seal'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import { toAuthenticatedDevice } from '../rpc/server/pairing/device-principal'
import { GatewayCommandAuthority } from './gateway-command-authority'
import { GatewayNetworkHost, type GatewayNetworkHostOptions } from './gateway-network-host'
import { GatewayShadowStore } from './gateway-shadow-store'
import { GatewayShadow } from './gateway-shadow'
import { GatewayCloudDelivery } from './gateway-cloud-delivery'
import { fakeGatewayAccount, testGateway } from './gateway-cloud-delivery.test-fixture'
import { goalCardsThread } from './gateway-goal-cards.test-fixture'
import { presentationThread } from './gateway-presentation-thread.test-fixture'

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const close of cleanup.splice(0).toReversed()) {
    close()
  }
})

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gateway-phone-'))
  const registry = new DeviceRegistry(root)
  const projection = new GatewayShadowStore(join(root, 'projection.sqlite'))
  const shadow = new GatewayShadow(
    projection,
    {
      orchestration: () => null,
      structuredPrompts: () => null,
      sharedBotApprovals: () => null,
      botItems: () => null,
      botChats: () => null
    },
    () => {}
  )
  cleanup.push(() => {
    shadow.stop()
    rmSync(root, { recursive: true, force: true })
  })
  const rawHost = nacl.box.keyPair()
  const keypair = { ...rawHost, publicKeyB64: Buffer.from(rawHost.publicKey).toString('base64') }
  const makePhone = (scope: 'mobile' | 'runtime' = 'mobile') => {
    const key = nacl.sign.keyPair()
    const parent = registry.addDevice('Fixture code', scope)
    const phone = registry.forkDeviceKey(
      parent.deviceId,
      Buffer.from(key.publicKey).toString('base64'),
      'Phone'
    )
    registry.updateLastSeen(phone.deviceId)
    return {
      key,
      id: phone.deviceId,
      connection: {
        device: toAuthenticatedDevice(registry.getDevice(phone.deviceId)!),
        browser: false,
        signal: new AbortController().signal
      }
    }
  }
  const phone = makePhone()
  let clock = 1_700_000_000_000
  let account = 'fixture-owner'
  const apply = vi.fn(async () => ({ status: 'applied' as const, resourceId: 'fixture' }))
  const authority = new GatewayCommandAuthority({
    claim: async (input) => projection.claimCommand(input),
    finish: async (input) => projection.finishCommand(input),
    resolution: async (id) => projection.decisionResolution(id),
    snapshot: () => shadow.snapshot(),
    refresh: async () => {},
    now: () => clock,
    apply
  })
  const build = (devices = registry, options: Partial<GatewayNetworkHostOptions> = {}) =>
    new GatewayNetworkHost({
      registry: devices,
      keypair,
      reader: shadow,
      authority,
      now: () => clock,
      currentAccount: () => account,
      displayName: () => 'Fixture Mac',
      isServing: () => true,
      ...options
    })
  const host = build()
  const grant = async (deviceId = phone.id) =>
    host.admin('gateway.admin.grant', { schemaVersion: 1, deviceId })
  await grant()
  const request = (method: string, params: unknown = { schemaVersion: 1 }) =>
    host.phone(method, params, phone.connection, () => {})
  const probe = GatewayProbeSchema.parse(await request('gateway.probe'))

  const command = (overrides: Partial<Extract<GatewayCommand, { type: 'messageBot' }>> = {}) => ({
    schemaVersion: 1 as const,
    type: 'messageBot' as const,
    clientOperationKey: randomUUID(),
    targetGatewayId: probe.gatewayId,
    authorityEpoch: probe.authorityEpoch,
    expiresAt: clock + 100,
    botId: 'bot',
    text: 'Fixture message',
    ...overrides
  })
  const held = async (
    command: GatewayCommand,
    submittedAt = clock,
    signingKey = phone.key.secretKey
  ) => {
    const header = {
      schemaVersion: 1 as const,
      gatewayId: probe.gatewayId,
      deviceId: phone.id,
      grantId: probe.grantId,
      clientOperationKey: command.clientOperationKey,
      submittedAt,
      expiresAt: command.expiresAt
    }
    const body: GatewayHeldBody = { ...header, dedupId: gatewayHeldDedupId(header), command }
    return sealGatewayHeldCommand(
      NODE_PAIRED_E2EE_PRIMITIVES,
      probe.encryptionKey,
      body,
      async (bytes) => nacl.sign.detached(bytes, signingKey)
    )
  }
  return {
    root,
    keypair,
    registry,
    projection,
    shadow,
    host,
    phone,
    probe,
    grant,
    makePhone,
    request,
    build,
    apply,
    command,
    held,
    now: () => clock,
    advance: (ms: number) => {
      clock += ms
    },
    switchAccount: () => {
      account = 'different-owner'
    }
  }
}

it('advertises a cloud route without exposing task access on the relay', async () => {
  const { build, registry, phone, makePhone, probe } = await fixture()
  const cloudGateway = { gatewayId: randomUUID(), label: 'office-gateway', connected: true }
  const host = build(registry, { cloudGateways: () => ({ cloudGateway }) })
  const request = (method: string, connection = phone.connection) =>
    host.phone(method, { schemaVersion: 1 }, connection, () => {})

  await expect(request('gateway.probe', makePhone().connection)).rejects.toThrow()
  await expect(request('gateway.probe')).resolves.toMatchObject({
    gatewayId: probe.gatewayId,
    cloudGateway
  })
  await expect(request('gateway.cloudPairing')).rejects.toThrow()
})

it('says what it can send of a chat where it answers with chats, in its probe and in each lease', async () => {
  const rig = await fixture()
  expect(rig.probe).not.toHaveProperty('goalCardsVersion')
  expect(rig.probe).not.toHaveProperty('supportsTranscriptPresentation')
  const host = rig.build(rig.registry, { gatewayKind: () => 'mac', thread: async () => ({}) })
  const { connection } = rig.phone
  const probe = GatewayProbeSchema.parse(
    await host.phone('gateway.probe', { schemaVersion: 1 }, connection, () => {})
  )
  expect(probe).toEqual({
    ...rig.probe,
    gatewayKind: 'mac',
    goalCardsVersion: 1,
    supportsTranscriptPresentation: 1
  })
  // The one a phone's own tests read has what a real one has.
  const { probe: known } = presentationThread
  expect(GatewayProbeSchema.parse(known)).toEqual(known)
  expect(Object.keys(known).toSorted()).toEqual(
    Object.keys(JSON.parse(JSON.stringify(probe))).toSorted()
  )
  // One from a gateway that has no presentation is still read.
  expect(GatewayProbeSchema.parse(goalCardsThread.probe)).toEqual(goalCardsThread.probe)
  const stop = new AbortController()
  const frames: unknown[] = []
  await host.phone(
    'gateway.events',
    { schemaVersion: 1, after: (await rig.shadow.snapshot()).cursor },
    { ...connection, signal: stop.signal },
    (frame) => {
      frames.push(frame)
      stop.abort()
    }
  )
  expect(frames).toMatchObject([
    { type: 'lease', probe: { goalCardsVersion: 1, supportsTranscriptPresentation: 1 } }
  ])
})

it('hands on what a phone asks of a chat, and refuses what this version has not', async () => {
  const rig = await fixture()
  const thread = vi.fn(async () => ({}))
  const host = rig.build(rig.registry, { thread })
  const ask = (params: Record<string, unknown>) =>
    host.phone('gateway.thread', params, rig.phone.connection, () => {})
  const { request, legacyRequest } = goalCardsThread
  await ask(request)
  await ask(legacyRequest)
  expect(thread.mock.calls).toMatchObject([
    [{ conversationId: 'home-chief', limit: 40, goalCardsVersion: 1 }, expect.any(Function)],
    [{ conversationId: 'home-chief', limit: 40 }, expect.any(Function)]
  ])
  expect(thread.mock.calls[1]).not.toHaveProperty('0.goalCardsVersion')
  for (const asked of [{ goalCardsVersion: 2 }, { goalCardsVersion: true }, { goalCards: 1 }]) {
    await expect(ask({ ...legacyRequest, ...asked })).rejects.toMatchObject({
      code: 'gateway_invalid_request'
    })
  }
  expect(thread).toHaveBeenCalledTimes(2)
})

it('hands on the presentation and the page a phone asks for, the page only with the other', async () => {
  const rig = await fixture()
  const thread = vi.fn(async () => ({}))
  const host = rig.build(rig.registry, { thread })
  const ask = (params: Record<string, unknown>) =>
    host.phone('gateway.thread', params, rig.phone.connection, () => {})
  const { olderRequest, legacyRequest } = presentationThread
  await ask(olderRequest)
  expect(thread).toHaveBeenCalledWith(olderRequest, expect.any(Function))
  const { before } = olderRequest
  for (const asked of [
    { presentationVersion: 2 },
    { presentationVersion: true },
    { before },
    { before, goalCardsVersion: 1 },
    { presentationVersion: 1, before: { sequence: 3 } },
    { presentationVersion: 1, before: { ...before, sequence: -1 } },
    { presentationVersion: 1, before: { ...before, limit: 4 } }
  ]) {
    await expect(ask({ ...legacyRequest, ...asked })).rejects.toMatchObject({
      code: 'gateway_invalid_request'
    })
  }
  expect(thread).toHaveBeenCalledTimes(1)
})

it('enforces the phone method scope, with explicit version refusal and a named lease', async () => {
  const rig = await fixture()
  expect(rig.probe.displayName).toBe('Fixture Mac')
  rig.advance(GATEWAY_LEASE_MS)
  expect(await rig.request('gateway.probe')).toMatchObject({
    leaseExpiresAt: rig.probe.leaseExpiresAt + GATEWAY_LEASE_MS
  })
  expect(await rig.request('gateway.snapshot')).toEqual(await rig.shadow.snapshot())
  expect(
    await rig.request('gateway.submit', {
      schemaVersion: 1,
      delivery: 'live',
      command: rig.command()
    })
  ).toMatchObject({ status: 'applied' })
  for (const method of [
    'gateway.admin.grant',
    'gateway.terminal',
    'terminal.send',
    'files.read',
    'gateway.cancelTask'
  ]) {
    await expect(rig.request(method)).rejects.toMatchObject({ code: 'gateway_forbidden' })
  }
  for (const version of [0, 2, undefined]) {
    await expect(rig.request('gateway.snapshot', { schemaVersion: version })).rejects.toMatchObject(
      {
        code: 'gateway_version_unsupported',
        data: { supportedVersion: 1 }
      }
    )
  }
  const other = rig.makePhone()
  const desktop = rig.makePhone('runtime')
  await expect(rig.grant(desktop.id)).rejects.toMatchObject({ code: 'gateway_forbidden' })
  for (const method of GATEWAY_PHONE_METHODS) {
    for (const connection of [
      other.connection,
      desktop.connection,
      { ...rig.phone.connection, browser: true }
    ]) {
      await expect(
        rig.host.phone(method, { schemaVersion: 1 }, connection, () => {})
      ).rejects.toMatchObject({ code: 'gateway_forbidden' })
    }
  }
  rig.switchAccount()
  await expect(rig.request('gateway.snapshot')).rejects.toMatchObject({ code: 'gateway_forbidden' })
})

it.each(['direct', 'cloud'] as const)(
  'keeps the original phone actor when %s delivery reaches the Mac first',
  async (first) => {
    const rig = await fixture()
    const account = fakeGatewayAccount(rig.now)
    const mac = testGateway('Mac A', account, rig.now, {
      keypair: rig.keypair,
      gatewayId: rig.probe.gatewayId
    })
    const cloud = testGateway('Fixture cloud', account, rig.now)
    const owner = mac.enrollment()
    const alternate = cloud.enrollment()
    await owner.registerMac()
    const invitation = await owner.approveCloud(await alternate.newChallenge())
    await alternate.activateCloud(
      invitation.gatewayId,
      invitation.ciphertext,
      mac.descriptor.alertSigningKey
    )
    const command = rig.command()
    const packet = await rig.held(command)
    const inject = {
      client: account.client,
      now: rig.now,
      route: () => null,
      current: () => true,
      alerts: () => null,
      allowAlert: () => true,
      parallel: () => true
    }
    const cloudRelease = vi.fn(async () => ({ status: 'applied' as const }))
    const relay = new GatewayCloudDelivery({
      ...inject,
      enrollment: alternate,
      key: cloud.key,
      release: cloudRelease
    })
    const destination = new GatewayCloudDelivery({
      ...inject,
      enrollment: owner,
      key: mac.key,
      release: (envelope, admit) => rig.host.releaseHeld(envelope, undefined, admit)
    })
    try {
      if (first === 'direct') {
        await rig.host.releaseHeld(packet)
      }
      expect(await relay.forward(packet, () => true)).toMatchObject({ status: 'pending' })
      await relay.forward(packet, () => true)
      expect(account.envelopes.size).toBe(1)
      expect(rig.apply).toHaveBeenCalledTimes(first === 'direct' ? 1 : 0)
      await destination.drain()
      expect(await rig.host.releaseHeld(packet)).toMatchObject({
        status: 'applied',
        actor: { accountId: 'fixture-owner', deviceId: rig.phone.id }
      })
      expect(rig.apply).toHaveBeenCalledTimes(1)
      expect(cloudRelease).not.toHaveBeenCalled()
      expect([...account.envelopes.values()][0]?.receipt.held).toBe(false)
    } finally {
      destination.close()
      relay.close()
    }
  }
)

it('revalidates and deduplicates a sealed operation, and sends a compact receipt in the resumed stream', async () => {
  const rig = await fixture()
  const before = rig.projection.snapshot().cursor
  const original = rig.command()
  const box = await rig.held(original)
  expect(JSON.stringify(box)).not.toContain(original.text)
  const delivered = await rig.host.releaseHeld(box)
  expect(delivered).toMatchObject({ status: 'applied', actor: { deviceId: rig.phone.id } })
  expect(await rig.build(new DeviceRegistry(rig.root)).releaseHeld(box)).toEqual(delivered)
  expect(rig.apply).toHaveBeenCalledTimes(1)
  await expect(
    rig.host.releaseHeld({ ...box, expiresAt: box.expiresAt - 1 })
  ).rejects.toMatchObject({
    code: 'gateway_forbidden'
  })
  const other = rig.makePhone()
  const forged = await rig.held(rig.command(), undefined, other.key.secretKey)
  await expect(rig.host.releaseHeld(forged)).rejects.toMatchObject({ code: 'gateway_forbidden' })

  const stop = new AbortController()
  const frames: unknown[] = []
  await rig.host.phone(
    'gateway.events',
    { schemaVersion: 1, after: before },
    {
      ...rig.phone.connection,
      signal: stop.signal
    },
    (frame) => {
      frames.push(frame)
      if (frames.length === 3) {
        stop.abort()
      }
    }
  )
  expect(frames).toMatchObject([
    { type: 'lease' },
    { type: 'event', event: { change: { type: 'commandApplied' } } },
    { type: 'event', event: { change: { type: 'commandReceipt', status: 'applied' } } }
  ])
  expect(JSON.stringify(frames)).not.toContain(original.text)
})

it('expires held submissions and refuses a decision that changed during the outage', async () => {
  const rig = await fixture()
  const expired = await rig.held(rig.command())
  const open = {
    kind: 'decision' as const,
    id: 'decision',
    decisionType: 'question' as const,
    status: 'open' as const,
    occurredAt: 1,
    summary: 'Fixture question',
    sourceRevision: 'one',
    target: { kind: 'gate' as const, gateId: 'fixture' }
  }
  rig.projection.reconcile('orchestration', [{ kind: 'attention', attention: open }])
  const decision = await rig.held({
    ...rig.command(),
    expiresAt: expired.expiresAt + 2_000,
    type: 'answerDecision',
    attentionId: open.id,
    expectedRevision: rig.projection.snapshot().records[0]!.revision,
    answer: { kind: 'text', text: 'First' }
  })
  rig.projection.reconcile('orchestration', [
    {
      kind: 'attention',
      attention: {
        ...open,
        status: 'resolved',
        sourceRevision: 'two',
        recordedResolution: { answer: { kind: 'text', text: 'Winner' } }
      }
    }
  ])
  rig.advance(200)
  expect(await rig.host.releaseHeld(expired)).toMatchObject({ status: 'expired' })
  expect(await rig.host.releaseHeld(decision)).toMatchObject({
    status: 'conflict',
    resolution: { answer: { text: 'Winner' } }
  })
  const tooOld = await rig.held(rig.command(), expired.submittedAt - GATEWAY_MAX_HELD_AGE_MS)
  await expect(rig.host.releaseHeld(tooOld)).rejects.toMatchObject({
    code: 'gateway_invalid_request'
  })
  expect(rig.apply).not.toHaveBeenCalled()
})

it('persists cancellation before delivery and closes a revoked phone stream without changing pairing', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const rig = await fixture()
  const command = rig.command()
  const box = await rig.held(command)
  const firstCursor = rig.projection.snapshot().cursor
  const second = rig.makePhone()
  await rig.grant(second.id)
  expect(
    await rig.host.phone(
      'gateway.submit',
      {
        schemaVersion: 1,
        delivery: 'live',
        command: {
          ...rig.command(),
          type: 'cancelPendingCommand',
          pendingOperationKey: command.clientOperationKey
        }
      },
      second.connection,
      () => {}
    )
  ).toMatchObject({ status: 'applied' })
  expect(await rig.host.releaseHeld(box)).toMatchObject({ status: 'cancelled' })

  const stream = rig.host.phone(
    'gateway.events',
    {
      schemaVersion: 1,
      after: rig.projection.snapshot().cursor
    },
    rig.phone.connection,
    () => {}
  )
  const observed = expect(stream).rejects.toMatchObject({ code: 'gateway_forbidden' })
  const external = new DeviceRegistry(rig.root)
  expect(
    await rig
      .build(external)
      .admin('gateway.admin.revoke', { schemaVersion: 1, deviceId: rig.phone.id })
  ).toEqual({ revoked: true })
  rig.registry.listDevices({ fresh: true })
  await vi.advanceTimersByTimeAsync(1_000)
  await observed
  expect(rig.registry.lookupDeviceKey(rig.phone.id).kind).toBe('found')
  expect(new DeviceRegistry(rig.root).getDevice(rig.phone.id)?.gatewayGrant).toBeUndefined()
  await expect(rig.host.releaseHeld(box)).rejects.toMatchObject({ code: 'gateway_forbidden' })
  await rig.grant()
  const regranted = GatewayProbeSchema.parse(await rig.request('gateway.probe'))
  expect(regranted.grantId).not.toBe(rig.probe.grantId)
  const emit = vi.fn()
  await expect(
    rig.host.phone(
      'gateway.events',
      { schemaVersion: 1, after: firstCursor },
      rig.phone.connection,
      emit
    )
  ).resolves.toEqual({ type: 'end' })
  expect(emit).toHaveBeenCalledExactlyOnceWith({
    type: 'reset',
    reason: 'cursorExpired',
    cursor: rig.projection.snapshot().cursor
  })
  await expect(rig.host.releaseHeld(box)).rejects.toMatchObject({ code: 'gateway_forbidden' })
  expect(rig.apply).not.toHaveBeenCalled()
})

it('keeps attachment grants bound to the active owner, host, and current device revision', async () => {
  const { host, phone, makePhone, registry, grant, keypair, probe } = await fixture()
  let account = 'fixture-owner'
  const check = (device: typeof phone.connection.device) =>
    pairedAttachmentGrant(
      { registry, keypair, currentAccount: () => account, isServing: () => host.serving() },
      device,
      probe.gatewayId
    )
  const active = check(phone.connection.device)
  expect(active()).toBeUndefined()
  const unrelated = makePhone()
  expect(check(unrelated.connection.device)()).toBe('forbidden')
  expect(check(makePhone('runtime').connection.device)()).toBe('forbidden')

  account = 'different-owner'
  expect(active()).toBe('revoked')
  account = 'fixture-owner'
  await host.admin('gateway.admin.revoke', { schemaVersion: 1, deviceId: phone.id })
  expect(active()).toBe('revoked')
  await grant()
  expect(active()).toBe('revoked')
  const replacement = check(phone.connection.device)
  expect(replacement()).toBeUndefined()
  registry.removeDevice(phone.id)
  expect(replacement()).toBe('revoked')
  expect(check(phone.connection.device)()).toBe('revoked')
})
