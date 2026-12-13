import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetSecretStoreForTests,
  getSecretStore,
  hasSecretStore,
  setSecretStore
} from '../../shared/secure-storage/secret-store'
import type { KnotportCloudSessionExchangeResponse } from '../knotport-profiles/cloud-session/profile-cloud-session-exchange'
import {
  commitCloudSessionRotation,
  readCloudSession,
  signInCloudSession,
  signOutCloudSession,
  takeCloudSessionTicket
} from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { clearAllSavedKnotportAccounts } from '../knotport-profiles/cloud-session/saved-knotport-accounts-store'
import { ensureActiveKnotportProfile } from '../knotport-profiles/profile-index-store'
import { RuntimeClientEventBus } from '../runtime/client/events/runtime-client-event-bus'
import { publishHostDescriptor } from '../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  _setDesktopOwnerCommandSignerForTests,
  OwnerCommandSigner
} from '../security/owner-command-signer'
import {
  beginDesktopProcessLaunch,
  stageDesktopProcessAttachment,
  takeDesktopProcessLaunch
} from '../startup/desktop-process-launch'
import {
  acceptMacDesktopAttachment,
  connectMacDesktopAttachment,
  type MacDesktopClientChannel,
  type MacDesktopPeerChannel,
  type MacDesktopWindowLease
} from './mac-desktop-attachment'

const SOURCE = 'synthetic-original-installation'
const RUNTIME = 'synthetic-original-runtime'
const OWNER_REQUIREMENT = 'identifier "synthetic.original"'
const CLIENT_REQUIREMENT = 'identifier "synthetic.preview"'
const lease = (): MacDesktopWindowLease => ({
  sourceId: SOURCE,
  runtimeId: RUNTIME,
  accountId: 'synthetic-a',
  grantId: 'first-window-grant',
  expiresAt: Date.now() + 60_000
})

describe.skipIf(process.platform !== 'darwin')('enrolled local desktop attachment', () => {
  let path: string
  let signer: OwnerCommandSigner
  let hostKeyId: string
  const enrollment = () => ({ sourceId: SOURCE, hostKeyId, codeRequirement: OWNER_REQUIREMENT })
  const events = new RuntimeClientEventBus({
    makeTitleGateKey: (raw) => raw,
    onConsumerAvailabilityChanged: () => {}
  })
  const runtimePorts = {
    getRuntimeId: () => RUNTIME,
    onClientEvent: events.on.bind(events),
    bots: { listing: () => ({ bots: [], botsEnabled: true }) }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements the runtime methods exercised by the owner connection.
  const runtime = runtimePorts as unknown as KnotportRuntimeService

  beforeEach(async () => {
    path = await mkdtemp(join(tmpdir(), 'kp-enrolled-attachment-'))
    signer = new OwnerCommandSigner({
      filePath: join(path, 'fixture.ed25519'),
      secretStore: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(value),
        decryptString: (value) => value.toString()
      }
    })
    await signer.ensurePersisted()
    hostKeyId = signer.getOrCreateBotHostKeyId()
    await signer.requireBotHostKey(hostKeyId)
    _setDesktopOwnerCommandSignerForTests(signer)
    publishHostDescriptor(RUNTIME, { installationId: SOURCE })
  })

  afterEach(async () => {
    _setDesktopOwnerCommandSignerForTests(null)
    publishHostDescriptor(RUNTIME, null)
    await rm(path, { recursive: true, force: true })
  })

  function fixture(readLease?: () => MacDesktopWindowLease | null) {
    const wire: unknown[] = []
    const uid = process.getuid!()
    let owner = { uid, codeRequirement: OWNER_REQUIREMENT }
    let client = { uid, codeRequirement: CLIENT_REQUIREMENT }
    let closed = false
    let currentLease: MacDesktopWindowLease | null = lease()
    function peer(endpoint: () => typeof owner): MacDesktopPeerChannel {
      return {
        verifyPeer(expected) {
          const observed = endpoint()
          return !closed &&
            observed.uid === expected.uid &&
            observed.codeRequirement === expected.codeRequirement
            ? observed
            : null
        },
        close: () => {
          closed = true
        }
      }
    }
    const server = () =>
      acceptMacDesktopAttachment(
        peer(() => client),
        CLIENT_REQUIREMENT,
        runtime,
        readLease ?? (() => currentLease)
      )
    function channel(
      override?: Partial<Pick<MacDesktopClientChannel, 'proveOwner' | 'openWindow'>>
    ): MacDesktopClientChannel {
      const accepted = server()
      return {
        ...peer(() => owner),
        async proveOwner(nonce) {
          wire.push({ nonce })
          const reply = await (override?.proveOwner ?? accepted.proveOwner)(nonce)
          wire.push(reply)
          return reply
        },
        async openWindow(expected) {
          wire.push('openWindow')
          return (override?.openWindow ?? accepted.openWindow)(expected)
        }
      }
    }
    return {
      wire,
      channel,
      server,
      closed: () => closed,
      changeOwner: () => {
        owner = { ...owner }
      },
      changeClient: () => {
        client = { ...client }
      },
      wrongOwnerApp: () => {
        owner = { ...owner, codeRequirement: 'identifier "synthetic.other"' }
      },
      wrongClientApp: () => {
        client = { ...client, codeRequirement: 'identifier "synthetic.other"' }
      },
      wrongClientUser: () => {
        client = { ...client, uid: uid + 1 }
      },
      replaceLease: (next: MacDesktopWindowLease | null) => {
        currentLease = next
      }
    }
  }

  it('retires a window when its account authority disappears during event delivery', async () => {
    const a = fixture()
    const grantB = { ...lease(), accountId: 'synthetic-b', grantId: 'window-b' }
    let readingB = true
    const b = fixture(() => {
      if (!readingB) {
        throw new Error('Account authority unavailable')
      }
      return grantB
    })
    const windowA = await connectMacDesktopAttachment(enrollment(), async () => a.channel())
    const windowB = await connectMacDesktopAttachment(enrollment(), async () => b.channel())
    const receivedA = vi.fn()
    const receivedB = vi.fn()
    const stopB = windowB.subscribe(receivedB)
    const stopA = windowA.subscribe(receivedA)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-b' })
      expect(receivedB).toHaveBeenCalledTimes(1)
      readingB = false
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-a' })
      readingB = true
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-b' })
      expect(receivedA).toHaveBeenCalledTimes(1)
      expect(receivedB).toHaveBeenCalledTimes(1)
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject({ ok: true })
      await expect(windowB.call('bots.list', undefined)).rejects.toThrow(
        'authorization is unavailable'
      )
    } finally {
      log.mockRestore()
      stopA()
      stopB()
      windowA.close?.()
      windowB.close?.()
    }
  })

  it('keeps two sign-in lifecycles independent until the shared installation is revoked', async () => {
    const previousStore = hasSecretStore() ? getSecretStore() : null
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(value),
      decryptString: (value) => value.toString(),
      describeProtectionGap: () => null,
      describeSealing: () => ({ kind: 'os-keychain' })
    })
    let now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    let installationEnrolled = true
    const accounts: { profileId: string; userDataPath: string }[] = []
    const cleanups: (() => void)[] = []

    function account(accountId: string) {
      const userDataPath = join(path, accountId)
      const profileId = ensureActiveKnotportProfile(userDataPath).profile.id
      accounts.push({ profileId, userDataPath })
      const ticket = () => takeCloudSessionTicket(profileId, userDataPath)
      const read = () => readCloudSession(profileId, userDataPath)
      let exchangeNumber = 0
      const exchange = (lifetime: number): KnotportCloudSessionExchangeResponse => ({
        accessToken: `synthetic-access-${++exchangeNumber}`,
        refreshToken: `synthetic-refresh-${exchangeNumber}`,
        expiresAt: now + lifetime,
        capabilities: { flags: {}, refreshedAt: now },
        cloud: {
          userId: accountId,
          cloudProfileId: profileId,
          email: 'fixture@example.test',
          linkedAt: now
        }
      })
      return {
        signIn(lifetime: number) {
          signInCloudSession(profileId, userDataPath, exchange(lifetime), { requireSealed: true })
          const { generation } = ticket()
          // The fixture supplies the server-confirmed representation for this sign-in only.
          const representation = {
            accountId,
            grantId: `${accountId}-${generation}`,
            sourceId: SOURCE,
            runtimeId: RUNTIME
          }
          const currentLease = (): MacDesktopWindowLease | null => {
            const current = read()
            return installationEnrolled &&
              ticket().generation === generation &&
              current.status === 'found' &&
              current.session.identity?.userId === accountId
              ? { ...representation, expiresAt: current.session.expiresAt }
              : null
          }
          return () =>
            connectMacDesktopAttachment(enrollment(), async () => fixture(currentLease).channel())
        },
        renew(lifetime: number) {
          const current = read()
          if (current.status !== 'found') {
            throw new Error('Expected a signed-in fixture profile')
          }
          expect(
            commitCloudSessionRotation(
              profileId,
              userDataPath,
              ticket(),
              current.session,
              exchange(lifetime)
            )
          ).not.toBeNull()
        },
        signOut: () => signOutCloudSession(profileId, userDataPath)
      }
    }

    try {
      const a = account('synthetic-a')
      const b = account('synthetic-b')
      const connectA = a.signIn(1_000)
      const firstB = b.signIn(1_000)
      const windowA = await connectA()
      const windowB = await firstB()
      const receivedA = vi.fn()
      const receivedB = vi.fn()
      cleanups.push(
        windowA.subscribe(receivedA),
        windowB.subscribe(receivedB),
        () => windowA.close?.(),
        () => windowB.close?.()
      )

      a.renew(10_000)
      b.renew(2_000)
      now += 1_500
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-b' })
      expect(receivedA).not.toHaveBeenCalled()
      expect(receivedB).toHaveBeenCalledTimes(1)
      now += 1_000
      await expect(windowB.call('bots.list', undefined)).rejects.toThrow(
        'authorization is unavailable'
      )
      await expect(firstB()).rejects.toThrow('authorization is unavailable')
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject({ ok: true })

      const secondB = b.signIn(10_000)
      const reconnectedB = await secondB()
      cleanups.push(reconnectedB.subscribe(receivedB), () => reconnectedB.close?.())
      b.signOut()
      const thirdB = b.signIn(10_000)
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-b' })
      expect(receivedB).toHaveBeenCalledTimes(1)
      await expect(reconnectedB.call('bots.list', undefined)).rejects.toThrow(
        'authorization is unavailable'
      )
      await expect(secondB()).rejects.toThrow('authenticated')
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject({ ok: true })

      const newB = await thirdB()
      cleanups.push(newB.subscribe(receivedB), () => newB.close?.())
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-b' })
      expect(receivedB).toHaveBeenCalledTimes(2)
      installationEnrolled = false
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-a' })
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-b' })
      expect(receivedA).not.toHaveBeenCalled()
      expect(receivedB).toHaveBeenCalledTimes(2)
      await expect(windowA.call('bots.list', undefined)).rejects.toThrow(
        'authorization is unavailable'
      )
      await expect(newB.call('bots.list', undefined)).rejects.toThrow(
        'authorization is unavailable'
      )
      await expect(connectA()).rejects.toThrow('authenticated')
      await expect(thirdB()).rejects.toThrow('authenticated')
    } finally {
      cleanups.forEach((cleanup) => cleanup())
      clock.mockRestore()
      try {
        await Promise.all(
          accounts.map(({ profileId, userDataPath }) =>
            clearAllSavedKnotportAccounts(profileId, userDataPath)
          )
        )
      } finally {
        if (previousStore) {
          setSecretStore(previousStore)
        } else {
          _resetSecretStoreForTests()
        }
      }
    }
  })

  it('sends no request or protected reply for missing enrollment, a wrong application or a wrong user', async () => {
    const unverifiedOwner = fixture()
    const connect = vi.fn(async () => unverifiedOwner.channel())
    await expect(connectMacDesktopAttachment(null, connect)).rejects.toThrow('enrolled')
    expect(connect).not.toHaveBeenCalled()
    unverifiedOwner.wrongOwnerApp()
    await expect(connectMacDesktopAttachment(enrollment(), connect)).rejects.toThrow(
      'authenticated'
    )
    expect(unverifiedOwner.wire).toEqual([])
    expect(unverifiedOwner.closed()).toBe(true)

    for (const mismatch of ['wrongClientApp', 'wrongClientUser'] as const) {
      const unverifiedClient = fixture()
      unverifiedClient[mismatch]()
      await expect(
        connectMacDesktopAttachment(enrollment(), async () => unverifiedClient.channel())
      ).rejects.toThrow('authenticated')
      expect(unverifiedClient.wire).toEqual([])
      expect(unverifiedClient.closed()).toBe(true)
    }
  })

  it('withholds the window port after a replay, a wrong pin or a channel replacement', async () => {
    const replay = fixture()
    const oldProof = signer.proveLocalRuntimeOwner('0'.repeat(64), {
      sourceId: SOURCE,
      runtimeId: RUNTIME
    })
    await expect(
      connectMacDesktopAttachment(enrollment(), async () =>
        replay.channel({
          proveOwner: async () => oldProof
        })
      )
    ).rejects.toThrow('authenticated')
    expect(replay.wire).not.toContain('openWindow')

    const wrongKey = fixture()
    const wrongPin = (hostKeyId[0] === 'A' ? 'B' : 'A') + hostKeyId.slice(1)
    await expect(
      connectMacDesktopAttachment({ ...enrollment(), hostKeyId: wrongPin }, async () =>
        wrongKey.channel()
      )
    ).rejects.toThrow('authenticated')
    expect(wrongKey.wire).not.toContain('openWindow')

    const changed = fixture()
    const accepted = changed.server()
    await expect(
      connectMacDesktopAttachment(enrollment(), async () =>
        changed.channel({
          async proveOwner(nonce) {
            const proof = await accepted.proveOwner(nonce)
            changed.changeOwner()
            return proof
          }
        })
      )
    ).rejects.toThrow('authenticated')
    expect(changed.wire).not.toContain('openWindow')
  })

  it('closes on owner-side peer replacement and permits only a freshly admitted reconnect', async () => {
    const old = fixture()
    const oldWindow = await connectMacDesktopAttachment(enrollment(), async () => old.channel())
    const oldEvents = vi.fn()
    const stop = oldWindow.subscribe(oldEvents)
    try {
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-a' })
      expect(oldEvents).toHaveBeenCalledTimes(1)
      old.changeClient()
      events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-a' })
      expect(old.closed()).toBe(true)
      expect(oldEvents).toHaveBeenCalledTimes(1)
      await expect(oldWindow.call('bots.list', undefined)).rejects.toThrow('authenticated')

      const fresh = fixture()
      fresh.replaceLease({ ...lease(), grantId: 'fresh-fixture-grant' })
      const next = await connectMacDesktopAttachment(enrollment(), async () => fresh.channel())
      try {
        await expect(next.call('bots.list', undefined)).resolves.toMatchObject({ ok: true })
        expect(fresh.wire[0]).not.toEqual(old.wire[0])
        events.emit({ type: 'activityMarksChanged', accountId: 'synthetic-a' })
        expect(oldEvents).toHaveBeenCalledTimes(1)
      } finally {
        next.close?.()
      }
    } finally {
      stop()
      oldWindow.close?.()
    }
  })

  it('admits the enrolled owner through product staging and refuses stale or revoked window leases', async () => {
    const original = fixture()
    const unproved = original.server()
    await expect(unproved.openWindow({ sourceId: SOURCE, runtimeId: RUNTIME })).rejects.toThrow(
      'authenticated'
    )
    await stageDesktopProcessAttachment(enrollment(), async () => original.channel())
    const launch = takeDesktopProcessLaunch()
    if (launch.kind !== 'attached' || !launch.connection) {
      throw new Error('Expected an admitted attached startup')
    }
    const preflightOwner = vi.fn(() => true)
    const startAttached = vi.fn()
    expect(beginDesktopProcessLaunch(launch, { preflightOwner, startAttached })).toBe(false)
    expect(preflightOwner).not.toHaveBeenCalled()
    expect(startAttached).toHaveBeenCalledWith(launch.connection)
    expect(original.wire).toHaveLength(3)
    expect(original.wire[0]).toMatchObject({ nonce: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(original.wire[1]).toMatchObject({ sourceId: SOURCE, runtimeId: RUNTIME })
    expect(Object.keys(original.wire[1] ?? {}).sort()).toEqual([
      'publicKey',
      'runtimeId',
      'signature',
      'sourceId'
    ])
    expect(original.wire[2]).toBe('openWindow')
    await expect(launch.connection.call('bots.list', undefined)).resolves.toMatchObject({
      ok: true
    })
    original.replaceLease({ ...lease(), expiresAt: Date.now() + 120_000 })
    await expect(launch.connection.call('bots.list', undefined)).resolves.toMatchObject({
      ok: true
    })
    const inFlight = launch.connection.call('bots.list', undefined)
    original.replaceLease(null)
    await expect(inFlight).rejects.toThrow('authorization is unavailable')
    original.replaceLease(lease())
    await expect(launch.connection.call('bots.list', undefined)).rejects.toThrow('authenticated')
    launch.connection.close?.()
    expect(original.closed()).toBe(true)

    const switched = fixture()
    const port = await connectMacDesktopAttachment(enrollment(), async () => switched.channel())
    switched.replaceLease({ ...lease(), grantId: 'other-verified-grant', accountId: 'synthetic-b' })
    await expect(port.call('bots.list', undefined)).rejects.toThrow('authorization is unavailable')
    expect(switched.closed()).toBe(true)
    const replaced = fixture()
    const replacedPort = await connectMacDesktopAttachment(enrollment(), async () =>
      replaced.channel()
    )
    replaced.changeOwner()
    await expect(replacedPort.call('bots.list', undefined)).rejects.toThrow('authenticated')
    expect(replaced.closed()).toBe(true)
    const expired = fixture()
    expired.replaceLease({ ...lease(), expiresAt: Date.now() - 1 })
    await expect(
      connectMacDesktopAttachment(enrollment(), async () => expired.channel())
    ).rejects.toThrow('authorization is unavailable')
    expect(expired.wire).toEqual([])
  })
})
