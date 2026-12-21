import { execFile } from 'node:child_process'
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createConnection, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotHostChallenge } from '../../shared/conversations/bot-host-wire'
import { AccountIdSchema } from '../../shared/conversations/people'
import { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { chatSyncClient } from '../people/chat/chat-sync-client'
import {
  _setDesktopOwnerCommandSignerForTests,
  OwnerCommandSigner
} from '../security/owner-command-signer'
import {
  cloudProfileWindowSignIn,
  createDesktopWindowAuthority,
  type VerifiedDesktopWindowSignIn
} from './desktop-window-authority'
import fixtures from './__fixtures__/window-authority.json'
import {
  acceptConfirmedMacDesktopAttachment,
  connectMacDesktopAttachment
} from './mac-desktop-attachment'
import { detachMacDesktopSignIn } from './mac-desktop-attachment-client'
import { connectResumableMacDesktopAttachment } from './mac-desktop-attachment-recovery'
import { createDesktopWindowRepresentations } from './desktop-window-representation'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { RuntimeClientEvent } from '../../shared/remote-runtime/session-graph/runtime-client-events'
import { publishHostDescriptor } from '../runtime/hosts/platform-probe/host-descriptor'
import { createWindowSocketClient } from './mac-desktop-window-socket-client'
import { serveMacDesktopWindowSocket } from './mac-desktop-window-socket-owner'
import { setSecretStore, _resetSecretStoreForTests } from '../../shared/secure-storage/secret-store'
import { readCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import {
  getKnotportCloudSessionPath,
  saveKnotportCloudSession
} from '../knotport-profiles/cloud-session/profile-cloud-session-store'

const baseUrl = 'https://bot-window.example.test'
const start = Date.parse(fixtures.server_now)
const source = { sourceId: 'local-original-fixture', runtimeId: 'local-runtime-fixture' }
const { primary_a: primary, attached_b: attached, rotated_b: rotated } = fixtures
let signer: OwnerCommandSigner
let hostKeyId: string
let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kp-window-authority-'))
  signer = new OwnerCommandSigner({
    filePath: join(directory, 'key.fixture'),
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
})

afterEach(async () => {
  _setDesktopOwnerCommandSignerForTests(null)
  publishHostDescriptor(source.runtimeId, null)
  _resetSecretStoreForTests()
  await rm(directory, { recursive: true, force: true })
})

it('retires a confirmed window when an independent process removes its saved sign-in', async () => {
  const original = signIn(primary, 'fixture-access')
  const { accountId, deviceId, appSignInId } = original
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plaintext) => Buffer.from(plaintext),
    decryptString: (ciphertext) => Buffer.from(ciphertext).toString(),
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  })
  const profileId = 'fixture-profile'
  const link = { userId: accountId, cloudProfileId: 'fixture-cloud-profile' }
  saveKnotportCloudSession(
    profileId,
    directory,
    {
      identity: link,
      confirmedSession: { accountId, deviceId, appSignInId },
      accessToken: 'fixture-access',
      refreshToken: 'fixture-refresh',
      expiresAt: Date.now() + 60_000,
      capabilities: { flags: {}, refreshedAt: 1 }
    },
    { requireSealed: true }
  )
  const current = cloudProfileWindowSignIn({
    profileId,
    userDataPath: directory,
    baseUrl,
    currentLink: () => link
  })
  expect(readCloudSession(profileId, directory).status).toBe('found')
  expect(current()?.appSignInId).toBe(appSignInId)
  await promisify(execFile)('/bin/rm', [getKnotportCloudSessionPath(profileId, directory)])
  expect(current()).toBeNull()
})

function signIn(fixture: typeof primary, token: string): VerifiedDesktopWindowSignIn {
  return {
    binding: {},
    accountId: AccountIdSchema.parse(fixture.body.account_id),
    deviceId: fixture.body.device_id,
    appSignInId: fixture.body.app_sign_in_id,
    auth: { baseUrl, accessToken: token },
    accessTokenExpiresAt: Date.parse(fixture.body.expires_at)
  }
}

function rig(freshB = false) {
  let now = start
  let elapsed = 0
  let active = true
  let answer: (fixture: typeof primary) => unknown = ({ body }) => ({
    ...body,
    host_key_id: hostKeyId
  })
  let replyStatus = 200
  let epochOverride: string | undefined
  let rejectChallenge = false
  let beforeReply: (() => Promise<void>) | undefined
  let beforeAttachChallenge: (() => Promise<void>) | undefined
  let attachedB = !freshB
  const challengeIds: string[] = []
  const paths: string[] = []
  const challenges = new Map<string, { challenge: BotHostChallenge; operation: string }>()
  const clock = { now: () => now, monotonic: () => elapsed }
  const key = createPublicKey({
    key: Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'),
      Buffer.from(signer.getOrCreateDeviceSigningPublicKey(), 'base64')
    ]),
    type: 'spki',
    format: 'der'
  })
  const fetchFixture: typeof fetch = async (url, init) => {
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    const bearer = headers.get('authorization')
    if (bearer !== 'Bearer a' && bearer !== 'Bearer b' && bearer !== 'Bearer b-rotated') {
      throw new Error('Unexpected fixture credential')
    }
    const fixture = bearer === 'Bearer a' ? primary : bearer === 'Bearer b' ? attached : rotated
    const path = new URL(String(url)).pathname
    paths.push(path)
    const body = JSON.parse(String(init?.body))
    if (path === '/v1/cloud/bots/host/challenge') {
      const operation: unknown = body.operation
      if (
        operation !== 'sync_enrolled' &&
        !(freshB && bearer !== 'Bearer a' && (operation === 'attach' || operation === 'detach'))
      ) {
        throw new Error('Unexpected fixture operation')
      }
      expect(body).toEqual({ operation, host_key_id: hostKeyId })
      if (rejectChallenge) {
        const refused = fixtures.wrong_host_at_challenge
        return Response.json(refused.body, { status: refused.status })
      }
      const challenge = {
        challenge_id: randomUUID(),
        nonce: hostKeyId,
        audience: baseUrl,
        account_id: AccountIdSchema.parse(fixture.body.account_id),
        device_id: fixture.body.device_id,
        representation_epoch:
          epochOverride ??
          (bearer === 'Bearer a' || attachedB ? fixture.body.representation_epoch : '0'),
        host_key_id: hostKeyId,
        expires_at: new Date(now + 30_000).toISOString()
      }
      challenges.set(challenge.challenge_id, { challenge, operation })
      if (operation === 'attach') {
        await beforeAttachChallenge?.()
      }
      return Response.json(challenge)
    }
    const { challenge, operation } = challenges.get(String(body.challenge_id))!
    challenges.delete(String(body.challenge_id))
    expect(path).toBe(`/v1/cloud/bots/host/${operation}`)
    challengeIds.push(body.challenge_id)
    expect(body.challenge_id).toBe(challenge.challenge_id)
    const text = Buffer.from(body.payload, 'base64url').toString('utf8')
    expect(text).toBe(
      operation === 'sync_enrolled' ? JSON.stringify(fixtures.request.payload) : '{}'
    )
    const digest = createHash('sha256').update(text).digest('hex')
    const message = [
      'knotport.bot-host.v1',
      baseUrl,
      operation,
      challenge.challenge_id,
      challenge.nonce,
      hostKeyId,
      challenge.account_id,
      challenge.device_id,
      challenge.representation_epoch,
      digest
    ].join('\n')
    expect(verify(null, Buffer.from(message), key, Buffer.from(body.signature, 'base64url'))).toBe(
      true
    )
    if (operation === 'attach') {
      expect(bearer).toBe('Bearer b')
      expect(attachedB).toBe(false)
      attachedB = true
      return Response.json({
        device_id: fixture.body.device_id,
        representation_epoch: fixture.body.representation_epoch
      })
    }
    if (operation === 'detach') {
      expect(attachedB).toBe(true)
      attachedB = false
      return Response.json({ detached: true })
    }
    await beforeReply?.()
    return Response.json(answer(fixture), { status: replyStatus })
  }
  const registration = new BotHostRegistration(
    chatSyncClient(fetchFixture),
    () => signer,
    clock.now
  )
  function window(initial: VerifiedDesktopWindowSignIn, onWithdraw?: () => void) {
    let current = initial
    const authority = createDesktopWindowAuthority({
      source,
      hostKeyId,
      clock,
      registration,
      isAdmitted: () => active,
      currentSignIn: () => current,
      onWithdraw
    })
    return {
      ...authority,
      replaceSignIn: (next: VerifiedDesktopWindowSignIn) => {
        current = next
      }
    }
  }
  return {
    registration,
    window,
    paths,
    holdAttachChallenge: (wait: () => Promise<void>) => {
      beforeAttachChallenge = wait
    },
    challengeIds,
    advance: (wall: number, monotonic = wall) => {
      now += wall
      elapsed += monotonic
    },
    setReply: (read: typeof answer, status = 200) => {
      answer = read
      replyStatus = status
    },
    delay: (wait: () => Promise<void>) => {
      beforeReply = wait
    },
    changeEpoch: (epoch: string) => {
      epochOverride = epoch
    },
    rejectHost: () => {
      rejectChallenge = true
    },
    withdrawInstallation: () => {
      active = false
    }
  }
}

it.skipIf(process.platform !== 'darwin')(
  'renews an idle native window and reopens it with a fresh grant after sleep without following a new sign-in',
  async () => {
    vi.useFakeTimers({ now: start, toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
    const endpoint = join(directory, 'resume.sock')
    const harness = rig()
    const first = { ...signIn(primary, 'a'), accessTokenExpiresAt: start + 600_000 }
    let current = first
    let currentOwner: ReturnType<typeof acceptConfirmedMacDesktopAttachment> | undefined
    harness.setReply(({ body }) => ({
      ...body,
      host_key_id: hostKeyId,
      expires_at: new Date(Date.now() + 15_000).toISOString()
    }))
    publishHostDescriptor(source.runtimeId, { installationId: source.sourceId })
    const runtimePorts = {
      getRuntimeId: () => source.runtimeId,
      bots: { listing: () => ({ bots: [], botsEnabled: true }) },
      onClientEvent: () => () => {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the runtime methods used by the owner window.
    const runtime = runtimePorts as unknown as KnotportRuntimeService
    const enrollment = { ...source, hostKeyId, codeRequirement: 'fixture-owner-release' }
    const sockets = new Set<Socket>()
    let acceptedConnections = 0
    const server = createServer((socket) => {
      acceptedConnections++
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      const binding = {}
      const channel = {
        verifyPeer: () => (socket.destroyed ? null : binding),
        close: () => socket.destroy()
      }
      serveMacDesktopWindowSocket(socket, channel, 'fixture-client-release', () => {
        currentOwner = acceptConfirmedMacDesktopAttachment({
          channel,
          runtime,
          clientCodeRequirement: 'fixture-client-release',
          currentEnrollment: () => enrollment,
          currentSignIn: () => current,
          registration: harness.registration
        })
        return currentOwner
      })
    })
    const dial = async () => {
      const socket = await new Promise<Socket>((resolve, reject) => {
        const stream = createConnection(endpoint)
        stream.once('error', reject)
        stream.once('connect', () => resolve(stream))
      })
      const binding = {}
      return createWindowSocketClient(socket, {
        verifyPeer: () => (socket.destroyed ? null : binding),
        close: () => socket.destroy()
      })
    }
    const reconnect = vi.fn(dial)
    const advance = async (ms: number) => {
      harness.advance(ms)
      await vi.advanceTimersByTimeAsync(ms)
    }
    let connection: Awaited<ReturnType<typeof connectResumableMacDesktopAttachment>> | undefined
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(endpoint, resolve)
      })
      connection = await connectResumableMacDesktopAttachment({
        enrollment,
        connect: dial,
        reconnect,
        stillEnrolled: () => true,
        attach: false,
        primaryJoin: true
      })
      for (let count = 2; count <= 8; count++) {
        await advance(7_600)
        await vi.waitFor(() => expect(harness.challengeIds).toHaveLength(count))
        // Flush the confirmed response and schedule the next timer before advancing again.
        await vi.waitFor(() =>
          expect(currentOwner?.leaseExpiresAt()).toBeGreaterThan(Date.now() + 10_000)
        )
      }
      expect(reconnect).not.toHaveBeenCalled()

      vi.setSystemTime(Date.now() + 45_000)
      harness.advance(45_000)
      expect(() => currentOwner?.leaseExpiresAt()).toThrow('authenticated')
      await vi.waitFor(() => expect(reconnect).toHaveBeenCalledOnce())
      await vi.waitFor(() => connection?.requireCurrent())
      await expect(connection.call('bots.list', undefined)).resolves.toMatchObject({ ok: true })
      expect(harness.challengeIds).toHaveLength(9)

      const beforeSignInChange = harness.paths.length
      current = { ...first, binding: {}, appSignInId: 'new-same-account-sign-in' }
      expect(() => currentOwner?.leaseExpiresAt()).toThrow('authenticated')
      await vi.waitFor(() => expect(reconnect).toHaveBeenCalledTimes(2))
      // The socket set can be empty before the server accepts the replacement.
      await vi.waitFor(() => expect(acceptedConnections).toBe(3))
      await vi.waitFor(() => expect(sockets.size).toBe(0))
      await advance(120_000)
      expect(reconnect).toHaveBeenCalledTimes(2)
      expect(harness.paths).toHaveLength(beforeSignInChange)
      expect(() => connection?.requireCurrent()).toThrow('authenticated')
    } finally {
      connection?.close?.()
      for (const socket of sockets) {
        socket.destroy()
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      vi.useRealTimers()
    }
  }
)

it('renews one enrolled sign-in with a fresh proof and withdraws B without changing A', async () => {
  const harness = rig()
  const a = harness.window(signIn(primary, 'a'))
  const sessionB = signIn(attached, 'b')
  const b = harness.window(sessionB)
  await a.confirm()
  await b.confirm()
  const grantA = a.currentLease()
  const grantB = b.currentLease()
  expect(grantA).toMatchObject({ accountId: primary.body.account_id, expiresAt: start + 15_000 })
  expect(grantB).toMatchObject({ accountId: attached.body.account_id, expiresAt: start + 8_000 })
  expect(grantA?.grantId).not.toBe(grantB?.grantId)
  expect(Object.keys(grantB ?? {}).sort()).toEqual([
    'accountId',
    'expiresAt',
    'grantId',
    'runtimeId',
    'sourceId'
  ])
  harness.advance(2_000)
  b.replaceSignIn({ ...signIn(rotated, 'b-rotated'), binding: sessionB.binding })
  await b.confirm()
  expect(b.currentLease()).toEqual({ ...grantB, expiresAt: start + 15_000 })
  expect(new Set(harness.challengeIds).size).toBe(3)
  b.revoke()
  expect(b.currentLease()).toBeNull()
  await expect(b.confirm()).rejects.toThrow('authorization is unavailable')
  expect(a.currentLease()).toEqual(grantA)
  expect(harness.paths).toHaveLength(6)
  harness.withdrawInstallation()
  expect(a.currentLease()).toBeNull()
})

it.each([
  { account_id: 'acct_unrelated_fixture' },
  { device_id: 'dev_unrelated_fixture' },
  { app_sign_in_id: 'asi_unrelated_fixture' },
  { app_sign_in_id: undefined },
  { host_key_id: fixtures.attached_b.body.host_key_id },
  { representation_epoch: '1000000010' },
  { expires_at: 'not-an-expiry' },
  { expires_at: fixtures.server_now }
])('rejects unusable confirmation %j', async (changes) => {
  const harness = rig()
  const b = harness.window(signIn(attached, 'b'))
  harness.setReply(({ body }) => ({ ...body, host_key_id: hostKeyId, ...changes }))
  await expect(b.confirm()).rejects.toThrow('authorization is unavailable')
  expect(b.currentLease()).toBeNull()
  expect(harness.paths).toHaveLength(2)
})

it.each([fixtures.fresh_b_before_attach, fixtures.stale_epoch_or_detached_b])(
  'rejects the server refusal without attachment or route changes',
  async (failure) => {
    const harness = rig()
    const b = harness.window(signIn(attached, 'b'))
    harness.setReply(() => failure.body, failure.status)
    await expect(b.confirm()).rejects.toThrow('authorization is unavailable')
    expect(harness.paths).toEqual([
      '/v1/cloud/bots/host/challenge',
      '/v1/cloud/bots/host/sync_enrolled'
    ])
  }
)

it('withholds a signed operation after a wrong-host response or epoch change', async () => {
  const harness = rig()
  const b = harness.window(signIn(attached, 'b'))
  await b.confirm()
  harness.changeEpoch('1000000010')
  await expect(b.confirm()).rejects.toThrow('authorization is unavailable')
  expect(b.currentLease()).toBeNull()
  expect(harness.challengeIds).toHaveLength(1)
  harness.rejectHost()
  const a = harness.window(signIn(primary, 'a'))
  await expect(a.confirm()).rejects.toThrow('authorization is unavailable')
  expect(harness.challengeIds).toHaveLength(1)
  expect(harness.paths.at(-1)).toBe('/v1/cloud/bots/host/challenge')
})

it('caps the lease at 15 seconds from request start even if the fixture advertises longer validity', async () => {
  const harness = rig()
  const tokenExpiry = start + 60_000
  const a = harness.window({ ...signIn(primary, 'a'), accessTokenExpiresAt: tokenExpiry })
  harness.setReply(({ body }) => ({
    ...body,
    host_key_id: hostKeyId,
    expires_at: new Date(tokenExpiry).toISOString()
  }))
  harness.delay(async () => {
    harness.advance(4_000)
  })
  await a.confirm()
  expect(a.currentLease()?.expiresAt).toBe(start + 15_000)
  harness.advance(11_000)
  expect(a.currentLease()).toBeNull()
})

it('does not revive an expired grant or accept a delayed reply after withdrawal or sign-in change', async () => {
  const harness = rig()
  const initial = signIn(attached, 'b')
  const b = harness.window(initial)
  b.replaceSignIn({ ...initial, accessTokenExpiresAt: start + 6_000 })
  await b.confirm()
  expect(b.currentLease()?.expiresAt).toBe(start + 6_000)
  harness.advance(-1_000, 6_000)
  expect(b.currentLease()).toBeNull()
  await expect(b.confirm()).rejects.toThrow('authorization is unavailable')

  for (const invalidate of [
    (port: typeof b) => port.revoke(),
    (port: typeof b) => port.replaceSignIn(signIn(attached, 'b'))
  ]) {
    const pendingWindow = harness.window(initial)
    const arrived = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    harness.delay(async () => {
      arrived.resolve()
      await release.promise
    })
    const request = pendingWindow.confirm()
    const rejected = expect(request).rejects.toThrow('authorization is unavailable')
    await arrived.promise
    invalidate(pendingWindow)
    release.resolve()
    await rejected
    expect(pendingWindow.currentLease()).toBeNull()
  }
})

it.skipIf(process.platform !== 'darwin')(
  'binds confirmation to the native channel and original incarnation',
  async () => {
    const wall = vi.spyOn(Date, 'now').mockReturnValue(start)
    publishHostDescriptor(source.runtimeId, { installationId: source.sourceId })
    const runtimePorts = {
      getRuntimeId: () => source.runtimeId,
      bots: { listing: () => ({ bots: [], botsEnabled: true }) }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements the runtime methods exercised by the owner connection.
    const runtime = runtimePorts as unknown as KnotportRuntimeService
    const enrollment = { ...source, hostKeyId, codeRequirement: 'identifier "fixture.owner"' }
    const signerB = signIn(attached, 'b')
    const { registration, paths, rejectHost } = rig()
    const peer = {}
    let bound = peer
    const channel = {
      verifyPeer: () => bound,
      close: () => {
        bound = {}
      }
    }
    try {
      const owner = acceptConfirmedMacDesktopAttachment({
        channel,
        runtime,
        clientCodeRequirement: 'identifier "fixture.client"',
        currentEnrollment: () => enrollment,
        currentSignIn: () => signerB,
        registration
      })
      expect(paths).toEqual([])
      const window = await connectMacDesktopAttachment(enrollment, async () => ({
        ...channel,
        ...owner
      }))
      await expect(window.call('bots.list', undefined)).resolves.toMatchObject({ ok: true })
      rejectHost()
      await expect(owner.renew()).rejects.toThrow('authorization is unavailable')
      expect(bound).not.toBe(peer)
      await expect(window.call('bots.list', undefined)).rejects.toThrow('authenticated')
      expect(paths).toHaveLength(3)
    } finally {
      wall.mockRestore()
    }
  }
)

it('withdraws an idle window at its confirmed deadline and clears the deadline on revoke', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const { window } = rig()
    const onWithdraw = vi.fn()
    const active = window(signIn(primary, 'a'), onWithdraw)
    await active.confirm()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(onWithdraw).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onWithdraw).toHaveBeenCalledTimes(1)
    expect(active.currentLease()).toBeNull()

    const onRevoked = vi.fn()
    const second = window(signIn(primary, 'a'), onRevoked)
    await second.confirm()
    second.revoke()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(onRevoked).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it.skipIf(process.platform !== 'darwin')(
  'requires explicit attachment for a fresh sealed sign-in and detaches it without retiring A',
  async () => {
    const wall = vi.spyOn(Date, 'now').mockReturnValue(start)
    publishHostDescriptor(source.runtimeId, { installationId: source.sourceId })
    const folder = await mkdtemp('/tmp/kpw-')
    const endpoint = join(folder, 'window.sock')
    const bots = ['one', 'two', 'three', 'four', 'five'].map((id) => ({ id, name: id }))
    const listeners = new Set<(event: RuntimeClientEvent) => void>()
    const runtimePorts = {
      getRuntimeId: () => source.runtimeId,
      bots: { listing: () => ({ bots, botsEnabled: true }) },
      onClientEvent: (listener: (event: RuntimeClientEvent) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements the runtime methods exercised by the owner connection.
    const runtime = runtimePorts as unknown as KnotportRuntimeService
    const enrollment = { ...source, hostKeyId, codeRequirement: 'fixture-owner-release' }
    const a = signIn(primary, 'a')
    const b = signIn(attached, 'b')
    const { registration, paths, holdAttachChallenge } = rig(true)
    const representations = createDesktopWindowRepresentations(registration)
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(value),
      decryptString: (value) => value.toString(),
      describeProtectionGap: () => null,
      describeSealing: () => ({ kind: 'os-keychain' })
    })
    const bLink = { userId: b.accountId, cloudProfileId: 'fixture-b-cloud-profile' }
    const writeB = (token: string) =>
      saveKnotportCloudSession(
        'fixture-b-profile',
        directory,
        {
          identity: bLink,
          confirmedSession: {
            accountId: b.accountId,
            deviceId: b.deviceId,
            appSignInId: b.appSignInId
          },
          accessToken: token,
          refreshToken: 'fixture-refresh',
          expiresAt: b.accessTokenExpiresAt,
          capabilities: { flags: {}, refreshedAt: start }
        },
        { requireSealed: true }
      )
    writeB('b')
    let next: typeof a | null = null
    let refreshB: (() => Promise<void>) | undefined
    let verifyOwnerSocket: (() => Promise<void>) | undefined
    const sockets = new Set<Socket>()
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      const signedIn = next
      const binding = {}
      const channel = {
        verifyPeer: () => (signedIn && !socket.destroyed ? binding : null),
        revalidatePeer: async () => verifyOwnerSocket?.(),
        close: () => socket.destroy()
      }
      serveMacDesktopWindowSocket(socket, channel, 'fixture-client-release', () => {
        const handshake = acceptConfirmedMacDesktopAttachment({
          channel,
          runtime,
          clientCodeRequirement: 'fixture-client-release',
          currentEnrollment: () => enrollment,
          ...(signedIn === b
            ? {
                profileSession: {
                  profileId: 'fixture-b-profile',
                  userDataPath: directory,
                  baseUrl,
                  currentLink: () => bLink
                }
              }
            : { currentSignIn: () => signedIn }),
          registration,
          representations
        })
        if (signedIn === b) {
          refreshB = handshake.renew
        }
        return handshake
      })
    })
    const dial = async (account: typeof a, connected?: (socket: Socket) => void) => {
      next = account
      const socket = await new Promise<Socket>((resolve, reject) => {
        const stream = createConnection(endpoint)
        stream.once('error', reject)
        stream.once('connect', () => resolve(stream))
      })
      connected?.(socket)
      const binding = {}
      return createWindowSocketClient(socket, {
        verifyPeer: () => (socket.destroyed ? null : binding),
        close: () => socket.destroy()
      })
    }
    const open = (account: typeof a, attach = false) =>
      connectMacDesktopAttachment(enrollment, () => dial(account), attach)
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(endpoint, resolve)
      })
      const refused = await promisify(execFile)(process.execPath, [
        '-e',
        `const s = require('node:net').createConnection(process.argv[1]);
         let bytes = 0;
         s.on('connect', () => s.write(JSON.stringify({ type: 'prove', id: 'knotport-1', nonce: 'a'.repeat(64) }) + '\\n'));
         s.on('data', chunk => bytes += chunk.length);
         s.on('error', () => {});
         s.on('close', () => process.stdout.write(String(bytes)));`,
        endpoint
      ])
      expect(refused.stdout).toBe('0')
      expect(paths).toEqual([])

      const windowA = await open(a)
      await expect(open(b)).rejects.toThrow()
      const arrived = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      holdAttachChallenge(async () => {
        arrived.resolve()
        await release.promise
      })
      let closeCandidate = () => {}
      const pending = expect(
        connectMacDesktopAttachment(
          enrollment,
          () => dial(b, (socket) => (closeCandidate = () => socket.destroy())),
          true
        )
      ).rejects.toThrow()
      try {
        await arrived.promise
        closeCandidate()
        await pending
        await vi.waitFor(() => expect(sockets.size).toBe(1))
      } finally {
        release.resolve()
      }
      holdAttachChallenge(async () => {})
      await expect(open(b)).rejects.toThrow()
      expect(paths.filter((path) => path.endsWith('/attach'))).toEqual([])
      const windowB = await open(b, true)
      const original = { ok: true, result: { bots } }
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject(original)
      await expect(windowB.call('bots.list', undefined)).resolves.toMatchObject(original)
      const aEvent = vi.fn()
      const bEvent = vi.fn()
      windowA.subscribe(aEvent)
      windowB.subscribe(bEvent)
      for (const listener of listeners) {
        listener({ type: 'activityMarksChanged', accountId: a.accountId })
      }
      await vi.waitFor(() => expect(aEvent).toHaveBeenCalledOnce())
      expect(bEvent).not.toHaveBeenCalled()
      writeB('b-rotated')
      await refreshB?.()
      await expect(windowB.call('bots.list', undefined)).resolves.toMatchObject(original)
      windowB.close?.()
      const reconnectedB = await open(b)
      await expect(reconnectedB.call('bots.list', undefined)).resolves.toMatchObject(original)
      await detachMacDesktopSignIn(enrollment, () => dial(b))
      await expect(reconnectedB.call('bots.list', undefined)).rejects.toThrow()
      await expect(windowB.call('bots.list', undefined)).rejects.toThrow()
      await expect(open(b)).rejects.toThrow()
      await expect(open(b, true)).rejects.toThrow()
      expect(paths.filter((path) => path.endsWith('/attach'))).toHaveLength(1)
      expect(paths.filter((path) => path.endsWith('/detach'))).toHaveLength(1)
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject(original)
      windowA.close?.()
      const reconnected = await open(a)
      await expect(reconnected.call('bots.list', undefined)).resolves.toMatchObject(original)
      const verifying = Promise.withResolvers<void>()
      const change = Promise.withResolvers<void>()
      verifyOwnerSocket = async () => {
        verifying.resolve()
        await change.promise
        throw new Error('The enrolled peer was replaced during verification')
      }
      const blocked = expect(reconnected.call('bots.list', undefined)).rejects.toThrow()
      await verifying.promise
      change.resolve()
      await blocked
      reconnected.close?.()
    } finally {
      for (const socket of sockets) {
        socket.destroy()
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(folder, { recursive: true, force: true })
      wall.mockRestore()
    }
  }
)
