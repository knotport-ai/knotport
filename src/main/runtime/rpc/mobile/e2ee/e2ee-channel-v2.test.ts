import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gzipSync } from 'node:zlib'
import nacl from 'tweetnacl'
import type { WebSocket } from 'ws'
import {
  encodeMobileE2EEV2Transcript,
  MOBILE_E2EE_KEX,
  validateMobileE2EEV2Handshake,
  type MobileE2EEV2Hello,
  type MobileE2EEV2Ready
} from '../../../../../shared/remote-runtime/e2ee/mobile-e2ee-v2-contract'
import {
  openMobileE2EEV2Frame,
  sealMobileE2EEV2Frame
} from '../../../../../shared/remote-runtime/e2ee/mobile-e2ee-v2-framing'
import { deriveSharedKey } from '../../../../../shared/remote-runtime/e2ee/node/e2ee-crypto'
import type { RpcBinarySendResult } from '../../transports/rpc-binary-sender'
import { E2EEChannel } from './e2ee-channel'
import { compressMobileE2EEV2Item } from './mobile-e2ee-v2-compressed-frame'
import { COMPRESSED_FRAMES_CLIENT_CAPABILITY } from '../../../../../shared/remote-runtime/e2ee/paired-e2ee-compressed-frame'
import { deriveMobileE2EEV2KeySchedule } from '../../../../../shared/remote-runtime/e2ee/node/mobile-e2ee-v2-node-key-schedule'
import {
  deriveMobileE2EEV3Secret,
  MobileE2EEV3NodeSession
} from '../../../../../shared/remote-runtime/e2ee/node/mobile-e2ee-v3-node-session'
import { DesktopMobileE2EEV2Session } from './mobile-e2ee-v2-desktop-session'
import { prepareEarlyRelayE2EESession } from '../mobile-e2ee-early-session'
import { buildRelayDataUpgradeHeaders } from '../../transports/relay-data-socket-opener'

const server = nacl.box.keyPair.fromSecretKey(new Uint8Array(32).fill(1))
const client = nacl.box.keyPair.fromSecretKey(new Uint8Array(32).fill(2))

function createMockWs() {
  const sent: { data: string | Buffer; options?: { binary?: boolean } }[] = []
  return {
    OPEN: 1 as const,
    readyState: 1,
    bufferedAmount: 0,
    send: vi.fn((data: string | Buffer, options?: { binary?: boolean }) => {
      sent.push({ data, options })
    }),
    sent
  }
}

function hello(): MobileE2EEV2Hello {
  return {
    type: 'e2ee_hello',
    v: 2,
    clientPublicKeyB64: Buffer.from(client.publicKey).toString('base64'),
    clientNonceB64: Buffer.from(new Uint8Array(32).fill(3)).toString('base64'),
    capabilities: { framing: [2], payloadKinds: ['text', 'binary'] },
    context: {
      protocol: 'knotport-mobile-e2ee',
      initiator: 'mobile',
      responder: 'desktop',
      transport: 'relay',
      relayHostId: 'AbCdEf0123_-xyZ9'
    }
  }
}

function setup(
  ws = createMockWs(),
  initialV2Session?: DesktopMobileE2EEV2Session,
  transport: 'direct' | 'relay' = 'relay'
) {
  const onReady = vi.fn()
  const onError = vi.fn()
  const resolveAuthenticatedDevice = vi.fn((token: string) =>
    token === 'valid-token'
      ? {
          deviceId: 'device-1',
          deviceToken: token,
          scope: 'mobile' as const,
          clientId: token,
          callerFingerprint: 'test-fingerprint',
          credentialRevision: 0
        }
      : null
  )
  const channel = new E2EEChannel(ws as unknown as WebSocket, {
    serverSecretKey: server.secretKey,
    resolveAuthenticatedDevice,
    onReady,
    onError,
    initialV2Session,
    transportContext:
      transport === 'relay' ? { transport, relayHostId: 'AbCdEf0123_-xyZ9' } : { transport },
    requireV2: transport === 'relay'
  })
  return { ws, channel, onReady, onError, resolveAuthenticatedDevice }
}

function startV2(ctx: ReturnType<typeof setup>, clientHello = hello()) {
  ctx.channel.handleRawMessage(JSON.stringify(clientHello))
  const ready = JSON.parse(ctx.ws.sent[0]!.data.toString()) as MobileE2EEV2Ready
  const handshake = validateMobileE2EEV2Handshake(clientHello, ready)!
  const schedule = deriveMobileE2EEV2KeySchedule({
    sharedSecret: deriveSharedKey(client.secretKey, server.publicKey),
    transcript: encodeMobileE2EEV2Transcript(handshake),
    clientNonce: handshake.clientNonce,
    desktopNonce: handshake.desktopNonce
  })
  return { ready, schedule }
}

function clientText(
  plaintext: string,
  schedule: ReturnType<typeof startV2>['schedule'],
  counter: bigint
): string {
  const frame = sealMobileE2EEV2Frame({
    payload: new TextEncoder().encode(plaintext),
    key: schedule.mobileToDesktopKey,
    sessionId: schedule.sessionId,
    direction: 'mobile-to-desktop',
    payloadKind: 'text',
    counter
  })
  return Buffer.from(frame).toString('base64')
}

function openServerFrame(
  frame: string | Buffer,
  kind: 'text' | 'binary',
  schedule: ReturnType<typeof startV2>['schedule'],
  counter: bigint
): Uint8Array | null {
  return openMobileE2EEV2Frame({
    frame: typeof frame === 'string' ? Buffer.from(frame, 'base64') : frame,
    key: schedule.desktopToMobileKey,
    sessionId: schedule.sessionId,
    direction: 'desktop-to-mobile',
    payloadKind: kind,
    expectedCounter: counter
  })
}

function authenticate(
  ctx: ReturnType<typeof setup>,
  schedule: ReturnType<typeof startV2>['schedule']
) {
  const transcriptHashB64 = Buffer.from(schedule.transcriptHash).toString('base64')
  ctx.channel.handleRawMessage(
    clientText(
      JSON.stringify({
        type: 'e2ee_auth',
        v: 2,
        transcriptHashB64,
        deviceToken: 'valid-token'
      }),
      schedule,
      0n
    )
  )
}

describe('E2EEChannel v2', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('rejects a captured authenticated mutating trace on a fresh socket', () => {
    const first = setup()
    const firstHandshake = startV2(first)
    const transcriptHashB64 = Buffer.from(firstHandshake.schedule.transcriptHash).toString('base64')
    const capturedAuth = clientText(
      JSON.stringify({ type: 'e2ee_auth', v: 2, transcriptHashB64, deviceToken: 'valid-token' }),
      firstHandshake.schedule,
      0n
    )
    const capturedMutation = clientText(
      JSON.stringify({ method: 'device.remove', params: { deviceId: 'device-1' } }),
      firstHandshake.schedule,
      1n
    )
    const firstMutation = vi.fn()
    first.channel.onMessage(firstMutation)
    first.channel.handleRawMessage(capturedAuth)
    first.channel.handleRawMessage(capturedMutation)
    expect(firstMutation).toHaveBeenCalledOnce()

    const second = setup()
    startV2(second)
    const replayedMutation = vi.fn()
    second.channel.onMessage(replayedMutation)
    second.channel.handleRawMessage(capturedAuth)
    second.channel.handleRawMessage(capturedMutation)
    expect(second.resolveAuthenticatedDevice).not.toHaveBeenCalled()
    expect(replayedMutation).not.toHaveBeenCalled()
  })

  it('preserves one queued counter order across text and binary replies', () => {
    const ctx = setup()
    const { schedule } = startV2(ctx)
    authenticate(ctx, schedule)
    ctx.ws.bufferedAmount = 9 * 1024 * 1024
    ctx.channel.onMessage((_request, textReply, binaryReply) => {
      textReply('one')
      binaryReply(new Uint8Array([2]))
    })
    ctx.channel.handleRawMessage(clientText('{"method":"status.get"}', schedule, 1n))
    expect(ctx.ws.sent).toHaveLength(2)

    ctx.ws.bufferedAmount = 0
    vi.runOnlyPendingTimers()
    expect(
      new TextDecoder().decode(openServerFrame(ctx.ws.sent[2]!.data, 'text', schedule, 1n)!)
    ).toBe('one')
    expect(openServerFrame(ctx.ws.sent[3]!.data, 'binary', schedule, 2n)).toEqual(
      new Uint8Array([2])
    )
    expect(ctx.ws.sent[3]!.options).toEqual({ binary: true })
  })

  it('drops a backlogged lossy binary reply without spending a counter, then sends once drained', () => {
    const ctx = setup()
    const { schedule } = startV2(ctx)
    authenticate(ctx, schedule)
    ctx.ws.bufferedAmount = 9 * 1024 * 1024
    const accepted: RpcBinarySendResult[] = []
    ctx.channel.onMessage((_request, _textReply, binaryReply) => {
      accepted.push(binaryReply(new Uint8Array([1]), { dropWhenBacklogged: true }))
    })
    ctx.channel.handleRawMessage(clientText('{"method":"browser.screencast"}', schedule, 1n))
    ctx.ws.bufferedAmount = 0
    vi.runOnlyPendingTimers()
    expect(ctx.ws.sent).toHaveLength(2)

    ctx.channel.handleRawMessage(clientText('{"method":"browser.screencast"}', schedule, 2n))
    expect(accepted).toEqual(['backlogged', true])
    expect(openServerFrame(ctx.ws.sent[2]!.data, 'binary', schedule, 1n)).toEqual(
      new Uint8Array([1])
    )
  })

  it('keeps a binary frame plain when the 6-byte compressed header would make it larger than the payload', () => {
    const base = new Uint8Array(2048)
    let state = 1
    for (let i = 0; i < base.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      base[i] = state >>> 24
    }
    // Find a prefix length where this runtime's zlib shrinks by 1..5 bytes so the 6-byte header would grow the frame.
    let boundaryPayload: Uint8Array | undefined
    for (let zeros = 1; zeros <= 200; zeros++) {
      const payload = base.slice()
      payload.fill(0, 0, zeros)
      const gzipped = gzipSync(payload, { level: 1 })
      if (gzipped.byteLength < payload.byteLength && gzipped.byteLength + 6 > payload.byteLength) {
        boundaryPayload = payload
        break
      }
    }
    expect(boundaryPayload).toBeDefined()
    const plain = { kind: 'binary' as const, plaintext: boundaryPayload! }
    expect(
      compressMobileE2EEV2Item(plain, [COMPRESSED_FRAMES_CLIENT_CAPABILITY], { compressible: true })
    ).toBe(plain)
  })
})

function v3Hello(): MobileE2EEV2Hello {
  const offer = hello()
  offer.capabilities.kex = MOBILE_E2EE_KEX
  return offer
}

function binaryFrame(data: string | Uint8Array): Buffer {
  if (typeof data === 'string') {
    throw new Error('Expected a WebSocket Binary frame')
  }
  return Buffer.from(data)
}

function sentV3Frame(ws: ReturnType<typeof createMockWs>, index: number): Buffer {
  const sent = ws.sent[index]!
  expect(sent.options).toEqual({ binary: true })
  return binaryFrame(sent.data)
}

function v3Peer(offer: MobileE2EEV2Hello, ready: MobileE2EEV2Ready): MobileE2EEV3NodeSession {
  const handshake = validateMobileE2EEV2Handshake(offer, ready)!
  const secret = deriveMobileE2EEV3Secret(
    client.secretKey,
    handshake.desktopEphemeralPublicKey!,
    client.secretKey,
    handshake.desktopPublicKey
  )!
  return new MobileE2EEV3NodeSession(
    secret,
    encodeMobileE2EEV2Transcript(handshake),
    'mobile-to-desktop'
  )
}

describe('E2EEChannel v3', () => {
  it('authenticates the first encrypted frame after early Relay readiness', () => {
    const ws = createMockWs()
    const offer = v3Hello()
    const attached = vi.fn((session: DesktopMobileE2EEV2Session) => setup(ws, session))
    const prepared = prepareEarlyRelayE2EESession({
      e2eeHelloJson: JSON.stringify(offer),
      serverSecretKey: server.secretKey,
      relayHostId: offer.context.relayHostId!,
      getClosedWith: () => null,
      hasChannel: () => attached.mock.calls.length > 0,
      attachSession: (_ws, session) => attached(session)
    })!
    expect(
      buildRelayDataUpgradeHeaders({
        connTicket: 'ticket',
        generation: 1,
        preparedEarlyE2EE: prepared
      })
    ).toHaveProperty('x-knotport-e2ee-framing', '3')
    const peer = v3Peer(offer, JSON.parse(prepared.readyJson))
    prepared.attach(ws as unknown as WebSocket)
    prepared.dispose()
    const ctx = attached.mock.results[0]!.value!
    const auth = Buffer.from(
      JSON.stringify({
        type: 'e2ee_auth',
        v: 2,
        transcriptHashB64: peer.transcriptHashB64,
        deviceToken: 'valid-token'
      })
    )
    ctx.channel.handleRawMessage(peer.seal(auth, 'text', 0))
    expect(ctx.onReady).toHaveBeenCalledOnce()
    expect(ws.sent).toHaveLength(1)
    expect(peer.open(sentV3Frame(ws, 0))).toMatchObject({ kind: 'text', lane: 0 })
    ctx.channel.destroy()
    peer.destroy()
  })

  it.each(['relay', 'direct'] as const)(
    'uses binary v3 frames and control lanes over %s',
    (transport) => {
      const ctx = setup(undefined, undefined, transport)
      const offer = v3Hello()
      if (transport === 'direct') {
        offer.context = {
          protocol: offer.context.protocol,
          initiator: 'mobile',
          responder: 'desktop',
          transport
        }
      }
      ctx.channel.handleRawMessage(JSON.stringify(offer))
      expect(typeof ctx.ws.sent[0]!.data).toBe('string')
      const ready: MobileE2EEV2Ready = JSON.parse(ctx.ws.sent[0]!.data.toString())
      expect(ready.selection).toMatchObject({ kex: 'ee-es-v3', cipher: 'aes-256-gcm' })
      const peer = v3Peer(offer, ready)
      const send = (text: string, lane: 0 | 1 = 0): void =>
        ctx.channel.handleRawMessage(peer.seal(Buffer.from(text), 'text', lane))
      send(
        JSON.stringify({
          type: 'e2ee_auth',
          v: 2,
          transcriptHashB64: peer.transcriptHashB64,
          deviceToken: 'valid-token'
        })
      )
      expect(ctx.onReady).toHaveBeenCalledOnce()
      const auth = peer.open(sentV3Frame(ctx.ws, 1))
      expect(auth).toMatchObject({ kind: 'text', lane: 0 })
      expect(JSON.parse(Buffer.from(auth!.payload).toString())).toMatchObject({
        type: 'e2ee_authenticated',
        transcriptHashB64: peer.transcriptHashB64
      })

      const onMessage = vi.fn((_request, reply, binaryReply) => {
        reply('{"ok":true}')
        binaryReply(new Uint8Array([1, 2, 3]))
      })
      ctx.channel.onMessage(onMessage)
      const onBinary = vi.fn()
      ctx.channel.onBinaryMessage(onBinary)
      send('{"id":"status","method":"status.get"}')
      expect(peer.open(sentV3Frame(ctx.ws, 2))).toMatchObject({ kind: 'text', lane: 0 })
      expect(peer.open(sentV3Frame(ctx.ws, 3))).toMatchObject({ kind: 'binary', lane: 1 })
      send('{"id":"bulk","method":"files.readChunk"}', 1)
      expect(peer.open(sentV3Frame(ctx.ws, 4))).toMatchObject({ kind: 'text', lane: 2 })
      expect(peer.open(sentV3Frame(ctx.ws, 5))).toMatchObject({ kind: 'binary', lane: 2 })
      for (const [index, method] of [
        'agentSession.cancel',
        'agentSession.queuedMessageDelete'
      ].entries()) {
        send(JSON.stringify({ id: method, method, params: {} }))
        const reply = sentV3Frame(ctx.ws, 6 + index * 2)
        expect(reply.subarray(0, 16).toString('hex')).toBe(
          `0300000000000000000000000000000${index + 2}`
        )
        expect(peer.open(reply)).toMatchObject({ kind: 'text', lane: 0 })
        expect(peer.open(sentV3Frame(ctx.ws, 7 + index * 2))).toMatchObject({
          kind: 'binary',
          lane: 1
        })
      }
      ctx.channel.handleRawMessage(peer.seal(Uint8Array.of(1, 2, 3), 'binary', 1))
      expect(onBinary).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(1, 2, 3))
      send('{"method":"status.get","method":"files.readChunk"}')
      send('{"method":"agent.send","params":{"att\\u0061chments":["image"]}}')
      expect(onMessage).toHaveBeenCalledTimes(4)
      expect(ctx.onError).toHaveBeenCalledTimes(2)
      ctx.channel.destroy()
      peer.destroy()
    }
  )

  it('uses fresh host ephemeral keys even with identical static identities and nonces', () => {
    const offer = v3Hello()
    const create = () =>
      DesktopMobileE2EEV2Session.create({
        hello: offer,
        expectedContext: { transport: 'relay', relayHostId: offer.context.relayHostId },
        serverSecretKey: server.secretKey,
        randomBytes: (length) => new Uint8Array(length).fill(7)
      })!
    const first = create()
    const second = create()
    expect(first.ready.desktopPublicKeyB64).toBe(second.ready.desktopPublicKeyB64)
    expect(first.ready.desktopNonceB64).toBe(second.ready.desktopNonceB64)
    expect(first.ready.desktopEphemeralPublicKeyB64).not.toBe(
      second.ready.desktopEphemeralPublicKeyB64
    )
    expect(first.transcriptHashB64).not.toBe(second.transcriptHashB64)

    const peer = v3Peer(offer, first.ready)
    const handshake = validateMobileE2EEV2Handshake(offer, first.ready)!
    const staticSecret = nacl.scalarMult(server.secretKey, handshake.clientPublicKey)
    const staticOnly = new MobileE2EEV3NodeSession(
      Buffer.concat([Buffer.alloc(32), staticSecret]),
      encodeMobileE2EEV2Transcript(handshake),
      'mobile-to-desktop'
    )
    const substituted = v3Peer(offer, {
      ...first.ready,
      desktopEphemeralPublicKeyB64: second.ready.desktopEphemeralPublicKeyB64
    })
    const bulk = binaryFrame(first.sealText('bulk', 2))
    const interactive = binaryFrame(first.sealText('interactive', 1))
    const control = binaryFrame(first.sealText('control', 0))
    const tampered = Buffer.from(control)
    tampered[1] = 2
    expect(peer.open(tampered)).toBeNull()
    expect(staticOnly.open(control)).toBeNull()
    expect(substituted.open(control)).toBeNull()
    expect(peer.open(binaryFrame(second.sealText('control', 0)))).toBeNull()
    expect(peer.open(control)?.payload).toEqual(new TextEncoder().encode('control'))
    expect(peer.open(interactive)?.lane).toBe(1)
    expect(peer.open(bulk)?.lane).toBe(2)
    expect(peer.open(control)).toBeNull()
    first.destroy()
    second.destroy()
    substituted.destroy()
    staticOnly.destroy()
    peer.destroy()
  })

  it('negotiates explicit es-v2 and retains the legacy frame format', () => {
    const ctx = setup()
    const offer = hello()
    offer.capabilities.kex = ['es-v2']
    const { ready, schedule } = startV2(ctx, offer)
    expect(ready.selection.kex).toBe('es-v2')
    expect(ready).not.toHaveProperty('desktopEphemeralPublicKeyB64')
    authenticate(ctx, schedule)
    expect(ctx.onReady).toHaveBeenCalledOnce()
    expect(typeof ctx.ws.sent[1]!.data).toBe('string')
    const prepared = prepareEarlyRelayE2EESession({
      e2eeHelloJson: JSON.stringify(offer),
      serverSecretKey: server.secretKey,
      relayHostId: offer.context.relayHostId!,
      getClosedWith: () => null,
      hasChannel: () => false,
      attachSession: vi.fn()
    })!
    expect(
      buildRelayDataUpgradeHeaders({
        connTicket: 'ticket',
        generation: 1,
        preparedEarlyE2EE: prepared
      })
    ).not.toHaveProperty('x-knotport-e2ee-framing')
    prepared.dispose()
    ctx.channel.destroy()
  })

  it('rejects oversized hellos and v3 authentication carried by a Text frame', () => {
    const ctx = setup()
    const offer = v3Hello()
    const helloText = JSON.stringify(offer)
    ctx.channel.handleRawMessage(helloText.padEnd(16 * 1024 + 1))
    expect(ctx.onError).toHaveBeenCalledWith(4001, 'Invalid handshake message')
    expect(ctx.ws.sent).toHaveLength(0)
    ctx.channel.handleRawMessage(helloText.padEnd(16 * 1024))
    const ready = JSON.parse(ctx.ws.sent[0]!.data.toString())
    const peer = v3Peer(offer, ready)
    const auth = Buffer.from(
      JSON.stringify({
        type: 'e2ee_auth',
        v: 2,
        transcriptHashB64: peer.transcriptHashB64,
        deviceToken: 'valid-token'
      })
    )
    ctx.channel.handleRawMessage(Buffer.from(peer.seal(auth, 'text', 0)).toString('base64'))
    expect(ctx.onReady).not.toHaveBeenCalled()
    expect(ctx.onError).toHaveBeenLastCalledWith(4001, 'Unauthorized')
    ctx.channel.destroy()
    peer.destroy()
  })

  it('reserves the 44-byte envelope in the Relay P0 wire limit', () => {
    const ctx = setup()
    const offer = v3Hello()
    ctx.channel.handleRawMessage(JSON.stringify(offer))
    const peer = v3Peer(offer, JSON.parse(ctx.ws.sent[0]!.data.toString()))
    const sendControl = (json: unknown): void =>
      ctx.channel.handleRawMessage(peer.seal(Buffer.from(JSON.stringify(json)), 'text', 0))
    sendControl({
      type: 'e2ee_auth',
      v: 2,
      transcriptHashB64: peer.transcriptHashB64,
      deviceToken: 'valid-token'
    })
    expect(peer.open(sentV3Frame(ctx.ws, 1))?.lane).toBe(0)
    const payload = 'x'.repeat(16340 - '{"ok":true,"payload":""}'.length)
    ctx.channel.onMessage((_request, reply) => {
      reply(JSON.stringify({ ok: true, payload }))
      reply(JSON.stringify({ ok: true, payload: `${payload}x` }))
    })
    sendControl({ id: 'status', method: 'status.get' })
    const control = sentV3Frame(ctx.ws, 2)
    const interactive = sentV3Frame(ctx.ws, 3)
    expect(control).toHaveLength(16384)
    expect(interactive).toHaveLength(16385)
    expect(peer.open(control)?.lane).toBe(0)
    expect(peer.open(interactive)?.lane).toBe(1)
    expect(ctx.onError).not.toHaveBeenCalled()
    ctx.channel.destroy()
    peer.destroy()
  })

  it('rejects an all-zero exchange and a downgraded selection', () => {
    const ctx = setup()
    const offer = v3Hello()
    ctx.channel.handleRawMessage(
      JSON.stringify({
        ...offer,
        clientPublicKeyB64: Buffer.alloc(32).toString('base64')
      })
    )
    expect(ctx.onError).toHaveBeenCalledOnce()
    expect(ctx.ws.sent).toHaveLength(0)
    const legacy = setup()
    const { ready } = startV2(legacy)
    expect(validateMobileE2EEV2Handshake(offer, ready)).toBeNull()
    ctx.channel.destroy()
    legacy.channel.destroy()
  })
})
