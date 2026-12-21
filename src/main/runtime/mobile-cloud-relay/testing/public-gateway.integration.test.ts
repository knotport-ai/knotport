// Drives the real desktop relay client against a running knotport-gateway.
// Runs only when KNOTPORT_GATEWAY_TEST_URL (a bare origin) and KNOTPORT_GATEWAY_TEST_KEY (a
// gateway key issued by its operator) are set; nothing here points at any server by default.
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import nacl from 'tweetnacl'
import WebSocketClient from 'ws'
import { DeviceRegistry } from '../../rpc/server/pairing/device-registry'
import { MobileSocketWiring } from '../../rpc/mobile/mobile-socket-wiring'
import { CloudRelayTransport } from '../../rpc/transports/relay-transport'
import { RelayPhoneHelloSchema } from '../../../../shared/remote-runtime/relay/mobile-relay-phone-protocol'
import { RelayControlClient } from '../control-channel/relay-control-client'
import {
  deriveRelayHostId,
  exchangeGatewayKeyAuthorization,
  relayIdentityFromToken,
  requestRelayAssignment
} from '../director/relay-http-client'
import { SimulatedMobileE2EEV2Peer } from './simulated-mobile-e2ee-v2-peer'

const gatewayUrl = process.env.KNOTPORT_GATEWAY_TEST_URL
const gatewayKey = process.env.KNOTPORT_GATEWAY_TEST_KEY
const accountId = process.env.KNOTPORT_GATEWAY_TEST_ACCOUNT ?? ''

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

type Phone = { socket: WebSocketClient; hello: Record<string, unknown>; replies: string[] }

describe.skipIf(!gatewayUrl || !gatewayKey)('desktop relay client against a public gateway', () => {
  const cleanups: (() => void | Promise<void>)[] = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).toReversed()) {
      await cleanup()
    }
  })

  it('registers the computer, pairs a phone end to end and brings it back with a resume token', async () => {
    const origin = gatewayUrl as string
    const keys = nacl.box.keyPair()
    const keypair = {
      publicKey: keys.publicKey,
      secretKey: keys.secretKey,
      publicKeyB64: Buffer.from(keys.publicKey).toString('base64')
    }
    const relayHostId = deriveRelayHostId(keys.publicKey)

    // Director: token, then assignment, through the client's own strict parsers.
    const authorization = await exchangeGatewayKeyAuthorization({
      gatewayOrigin: origin,
      gatewayKey: gatewayKey as string,
      keypair,
      fetch: globalThis.fetch
    })
    expect(authorization.expiresAt).toBeGreaterThan(Date.now())
    const assignment = await requestRelayAssignment({
      directorUrl: origin,
      relayToken: authorization.relayToken,
      relayHostId,
      reconnect: true,
      regionCorrection: { v: 1, action: 'issue-window' },
      fetch: globalThis.fetch
    })
    expect(assignment.cellUrl).toBe(origin)

    const userDataPath = mkdtempSync(join(tmpdir(), 'knotport-public-gateway-'))
    cleanups.push(() => rmSync(userDataPath, { recursive: true, force: true }))
    const registry = new DeviceRegistry(userDataPath)
    const device = registry.addDevice('Phone', 'mobile')
    const received: string[] = []
    const receivedBinary: Uint8Array[] = []
    const wiring = new MobileSocketWiring({
      deviceRegistry: registry,
      e2eeKeypair: keypair,
      onText: (_socket, plaintext, reply, sendBinary) => {
        received.push(plaintext)
        reply(JSON.stringify({ echo: plaintext }))
        sendBinary(new Uint8Array([9, 8, 7]))
      },
      onBinary: (_socket, bytes) => receivedBinary.push(new Uint8Array(bytes)),
      onClose: vi.fn()
    })

    // Cell: the real control client proves the host key against the gateway's challenge.
    let transport: CloudRelayTransport | null = null
    const opened: string[] = []
    const control = new RelayControlClient({
      cellUrl: assignment.cellUrl,
      relayJwt: authorization.relayToken,
      relayHostId,
      assignmentEpoch: assignment.assignmentEpoch,
      identity: relayIdentityFromToken(authorization.relayToken) ?? {
        userId: accountId,
        profileId: accountId,
        organizationId: ''
      },
      keypair,
      appVersion: 'integration-test',
      onConnectionOpen: (message) => {
        opened.push(message.connId)
        void transport?.openConnection(message)
      },
      onDrain: vi.fn(),
      onClose: vi.fn()
    })
    cleanups.push(() => control.closeNow())
    const ack = await control.connect()
    expect(ack.generation).toBeGreaterThan(0)
    expect(control.isLive()).toBe(true)
    transport = new CloudRelayTransport({
      cellUrl: assignment.cellUrl,
      relayHostId,
      generation: ack.generation
    })
    const liveTransport = transport
    cleanups.push(() => liveTransport.stop())
    wiring.attachTransport(liveTransport, (socket) => liveTransport.metadataFor(socket))
    await liveTransport.start()

    const connect = async (credential: string): Promise<Phone> => {
      const socket = new WebSocketClient(
        `${origin.replace(/^http/, 'ws')}/v1/connect/${relayHostId}`,
        {
          perMessageDeflate: false,
          headers: { authorization: `Bearer ${credential}` }
        }
      )
      cleanups.push(() => socket.terminate())
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve)
        socket.once('error', reject)
      })
      const helloText = new Promise<string>((resolve) =>
        socket.once('message', (raw) => resolve(raw.toString()))
      )
      socket.send(JSON.stringify({ type: 'relay-auth', v: 1, mode: 'connect', credential }))
      const hello = RelayPhoneHelloSchema.parse(JSON.parse(await helloText))
      expect(hello.ok).toBe(true)

      // From here on the relay sees only what the two ends seal for each other.
      const session = new SimulatedMobileE2EEV2Peer(nacl.box.keyPair(), keys.publicKey, relayHostId)
      const authenticated = deferred<void>()
      const replies: string[] = []
      let state: 'ready' | 'authenticated' | 'open' = 'ready'
      socket.on('message', (raw, isBinary) => {
        if (state === 'ready') {
          expect(session.acceptReady(JSON.parse(raw.toString()))).toBe(true)
          state = 'authenticated'
          socket.send(
            session.sealText(
              JSON.stringify({
                type: 'e2ee_auth',
                v: 2,
                transcriptHashB64: session.transcriptHashB64,
                deviceToken: device.token
              })
            )
          )
          return
        }
        const plaintext = isBinary
          ? session.openBinary(new Uint8Array(raw as Buffer))
          : session.openText(raw.toString())
        expect(plaintext).not.toBeNull()
        if (state === 'authenticated') {
          state = 'open'
          authenticated.resolve()
        } else {
          replies.push(
            typeof plaintext === 'string' ? plaintext : `binary:${Array.from(plaintext!)}`
          )
        }
      })
      socket.send(JSON.stringify(session.hello))
      await authenticated.promise
      for (let index = 0; index < 20; index += 1) {
        socket.send(session.sealText(`message-${credential.slice(0, 4)}-${index}`))
      }
      socket.send(session.sealBinary(new Uint8Array([1, 2, 3])))
      await vi.waitFor(() => expect(replies).toHaveLength(40), { timeout: 10_000 })
      return { socket, hello: hello as Record<string, unknown>, replies }
    }

    // Pairing with an invite the gateway issued to this computer.
    const invite = await control.createInvite(device.deviceId)
    expect(invite.inviteToken).toHaveLength(43)
    const first = await connect(invite.inviteToken)
    expect(first.hello.credentialKind).toBe('invite')
    // Every frame arrived once, in order, with its kind intact.
    expect(received.slice(0, 20)).toEqual(
      Array.from({ length: 20 }, (_, index) => `message-${invite.inviteToken.slice(0, 4)}-${index}`)
    )
    expect(receivedBinary).toEqual([new Uint8Array([1, 2, 3])])
    expect(first.replies.filter((reply) => reply === 'binary:9,8,7')).toHaveLength(20)

    // The phone's resume token: only its hash ever reaches the gateway.
    const resumeToken = randomBytes(32).toString('base64url')
    const installed = await control.installCredential({
      reqId: 'install-1',
      relayDeviceId: device.deviceId,
      newResumeTokenHash: createHash('sha256').update(resumeToken, 'utf8').digest('base64url'),
      authorization: { mode: 'relay-basis', basisConnId: opened[0] }
    })
    expect(installed.currentVersion).toBe(1)
    const status = await control.credentialInstallStatus(device.deviceId, 'install-1')
    expect(status.state).toBe('committed')
    first.socket.terminate()

    const resolved = await fetch(`${origin}/v1/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, relayHostId, resumeToken })
    })
    expect(resolved.status).toBe(200)
    expect((await resolved.json()).cellUrl).toBe(origin)

    const second = await connect(resumeToken)
    expect(second.hello).toMatchObject({
      credentialKind: 'resume',
      acceptedAs: 'current',
      acceptedCredentialVersion: 1
    })
    const confirmed = await control.confirmResume(opened[1], 'confirm-1')
    expect(confirmed.acceptedAs).toBe('current')

    // Revoked: the gateway closes the phone and refuses the token from then on.
    const closed = new Promise<number>((resolve) =>
      second.socket.once('close', (code) => resolve(code))
    )
    await control.revokeDevice(device.deviceId)
    await expect(closed).resolves.toBe(4401)
    const refused = new WebSocketClient(
      `${origin.replace(/^http/, 'ws')}/v1/connect/${relayHostId}`,
      {
        perMessageDeflate: false
      }
    )
    cleanups.push(() => refused.terminate())
    await new Promise<void>((resolve) => refused.once('open', () => resolve()))
    const refusal = new Promise<string>((resolve) =>
      refused.once('message', (raw) => resolve(raw.toString()))
    )
    refused.send(
      JSON.stringify({ type: 'relay-auth', v: 1, mode: 'connect', credential: resumeToken })
    )
    expect(RelayPhoneHelloSchema.parse(JSON.parse(await refusal))).toEqual({
      type: 'relay-hello',
      ok: false,
      code: 4401
    })
  }, 60_000)
})
