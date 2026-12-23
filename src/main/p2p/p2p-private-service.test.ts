import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  buildRelayAuthSigningPayload,
  decodeBase64Key,
  encodeBase64,
  verifyEd25519
} from '../../shared/p2p/p2p-crypto'
import { deriveRouteId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import {
  MAX_RELAY_FILE_BYTES,
  type P2pActiveTransport,
  type P2pEncryptedEnvelope
} from '../../shared/p2p/p2p-wire'
import { chunkFileBytes, P2pFileAssembler, type CompletedPrivateFile } from './p2p-file-transfer'
import { HttpP2pKeyDirectoryClient } from './p2p-key-directory-client'
import { P2pPeerIdentityKeys } from './p2p-peer-identity-keys'
import { P2pKeyChangedError, P2pPrivateService } from './p2p-private-service'
import { rawWsDataToBuffer } from './p2p-relay-wire'
import { createP2pSecretSealer } from './p2p-secret-seal'
import { P2pStoreDb } from './p2p-store-db'
import {
  P2pTransportMux,
  type P2pTransportChannel,
  type P2pTransportError
} from './p2p-transport-mux'
import {
  decodeRelayFrame,
  encodeRelayControlFrame,
  encodeRelayDataFrame,
  WssStatelessRelayChannel
} from './p2p-wss-relay-channel'

/** In-memory stateless relay hub with zero persistence, matching Mode A (online-only). */
class MockStatelessRelayHub {
  private readonly onlineEndpoints = new Map<
    P2pEndpointId,
    (envelope: P2pEncryptedEnvelope, transport: P2pActiveTransport) => void
  >()
  private readonly peerOnlineListeners = new Map<
    P2pEndpointId,
    (peerEndpointId: P2pEndpointId) => void
  >()
  readonly forwardedFrames: P2pEncryptedEnvelope[] = []

  createChannel(
    localEndpointId: P2pEndpointId,
    kind: 'direct_lan' | 'direct_wan' | 'stateless_relay' = 'stateless_relay'
  ): P2pTransportChannel & { setOnline: (online: boolean) => void } {
    let online = true
    let envelopeHandler:
      | ((envelope: P2pEncryptedEnvelope, fromTransport: P2pActiveTransport) => void)
      | undefined

    const registerIfOnline = () => {
      if (online && envelopeHandler) {
        this.onlineEndpoints.set(localEndpointId, envelopeHandler)
        for (const [otherId, listener] of this.peerOnlineListeners) {
          if (otherId !== localEndpointId) {
            listener(localEndpointId)
          }
        }
      } else {
        this.onlineEndpoints.delete(localEndpointId)
      }
    }

    return {
      kind,
      isPeerReachable: () => online,
      sendEnvelope: async (peerEndpointId, envelope) => {
        if (!online) {
          return { delivered: false, reason: 'UNREACHABLE' }
        }
        const targetHandler = this.onlineEndpoints.get(peerEndpointId)
        if (!targetHandler) {
          return { delivered: false, reason: 'PEER_OFFLINE' }
        }
        this.forwardedFrames.push(envelope)
        targetHandler(envelope, kind)
        return { delivered: true }
      },
      onEnvelope: (handler) => {
        envelopeHandler = handler
        registerIfOnline()
      },
      onPeerOnline: (handler) => {
        this.peerOnlineListeners.set(localEndpointId, handler)
      },
      setOnline: (nextOnline: boolean) => {
        online = nextOnline
        registerIfOnline()
      }
    }
  }
}

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('P2pPrivateService persistence, offline outbox, file transfer, and zero-leakage', () => {
  it('persists ratchet state across SQLite restarts and auto-flushes offline outbox when peer comes online', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-p2p-test-'))
    tempDirs.push(dir)
    const aliceDbPath = join(dir, 'alice.sqlite')
    const bobDbPath = join(dir, 'bob.sqlite')
    const aliceSealer = createP2pSecretSealer(new Uint8Array(32).fill(1))
    const bobSealer = createP2pSecretSealer(new Uint8Array(32).fill(2))

    const hub = new MockStatelessRelayHub()
    const aliceMux = new P2pTransportMux()
    const bobMux = new P2pTransportMux()
    const aliceRelay = hub.createChannel('person:alice:dev1')
    const bobRelay = hub.createChannel('person:bob:dev1')
    aliceMux.registerChannel(aliceRelay)
    bobMux.registerChannel(bobRelay)

    const aliceStore1 = new P2pStoreDb({ dbPath: aliceDbPath, sealer: aliceSealer })
    const bobStore1 = new P2pStoreDb({ dbPath: bobDbPath, sealer: bobSealer })
    const alice1 = new P2pPrivateService({
      localEndpointId: 'person:alice:dev1',
      store: aliceStore1,
      transportMux: aliceMux
    })
    const bob1 = new P2pPrivateService({
      localEndpointId: 'person:bob:dev1',
      store: bobStore1,
      transportMux: bobMux
    })

    // Bob goes offline before Alice sends.
    bobRelay.setOnline(false)
    const queued = await alice1.sendPrivateMessage({
      peerEndpointId: 'person:bob:dev1',
      body: 'Delivered once you return online',
      peerBundle: bob1.getPublicKeyBundle()
    })
    expect(queued.delivered).toBe(false)
    expect(queued.activeTransport).toBe('offline_queued')
    expect(alice1.getStatus('person:bob:dev1').pendingOutboxCount).toBe(1)

    // Simulate process restart for Alice: reopen SQLite DB from disk.
    alice1.dispose()
    aliceStore1.close()

    const aliceMux2 = new P2pTransportMux()
    const aliceRelay2 = hub.createChannel('person:alice:dev1')
    aliceMux2.registerChannel(aliceRelay2)
    const aliceStore2 = new P2pStoreDb({ dbPath: aliceDbPath, sealer: aliceSealer })
    const alice2 = new P2pPrivateService({
      localEndpointId: 'person:alice:dev1',
      store: aliceStore2,
      transportMux: aliceMux2
    })
    expect(alice2.getStatus('person:bob:dev1').pendingOutboxCount).toBe(1)

    // Bob comes back online -> Alice's outbox auto-flushes.
    bobRelay.setOnline(true)
    await new Promise((resolve) => setTimeout(resolve, 25))

    expect(alice2.getStatus('person:bob:dev1').pendingOutboxCount).toBe(0)
    const bobMsgs = bob1.listPrivateMessages('person:alice:dev1')
    expect(bobMsgs).toHaveLength(1)
    expect(bobMsgs[0].body).toBe('Delivered once you return online')

    // Bob replies using persisted ratchet session.
    const reply = await bob1.sendPrivateMessage({
      peerEndpointId: 'person:alice:dev1',
      body: 'Back online and got it!'
    })
    expect(reply.delivered).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(alice2.listPrivateMessages('person:bob:dev1').map((m) => m.body)).toEqual([
      'Delivered once you return online',
      'Back online and got it!'
    ])

    alice2.dispose()
    bob1.dispose()
    aliceStore2.close()
    bobStore1.close()
  })

  it('blocks sending on TOFU peer key change until explicitly verified', async () => {
    const hub = new MockStatelessRelayHub()
    const aliceMux = new P2pTransportMux()
    const bobMux = new P2pTransportMux()
    aliceMux.registerChannel(hub.createChannel('person:alice:dev1'))
    bobMux.registerChannel(hub.createChannel('person:bob:dev1'))

    const alice = new P2pPrivateService({
      localEndpointId: 'person:alice:dev1',
      store: new P2pStoreDb(),
      transportMux: aliceMux
    })
    const bobOriginal = new P2pPrivateService({
      localEndpointId: 'person:bob:dev1',
      store: new P2pStoreDb(),
      transportMux: bobMux
    })

    await alice.sendPrivateMessage({
      peerEndpointId: 'person:bob:dev1',
      body: 'Initial pinned message',
      peerBundle: bobOriginal.getPublicKeyBundle()
    })
    expect(alice.getStatus('person:bob:dev1').trustState).toBe('TOFU_PINNED')

    // Bob reinstalls with a brand-new identity keypair.
    const bobReinstalled = new P2pPrivateService({
      localEndpointId: 'person:bob:dev1',
      store: new P2pStoreDb(),
      transportMux: new P2pTransportMux()
    })

    await expect(
      alice.sendPrivateMessage({
        peerEndpointId: 'person:bob:dev1',
        body: 'Should fail on key change',
        peerBundle: bobReinstalled.getPublicKeyBundle()
      })
    ).rejects.toBeInstanceOf(P2pKeyChangedError)

    expect(alice.getStatus('person:bob:dev1').trustState).toBe('KEY_CHANGED')

    // Explicit verification accepts the rotated key and resets session cleanly.
    const verified = alice.verifyPeerKey('person:bob:dev1', {
      acceptKeyChange: true,
      newIdentityX25519Pub: bobReinstalled.getPublicKeyBundle().identityX25519Pub
    })
    expect(verified.trustState).toBe('VERIFIED')

    alice.dispose()
    bobOriginal.dispose()
    bobReinstalled.dispose()
  })

  it('verifies file chunking/reassembly, allows <= 100 MiB over relay, and rejects > 100 MiB over relay', async () => {
    // Direct assembler hash verification + tamper rejection.
    const sample = new Uint8Array(150_000)
    for (let i = 0; i < sample.length; i += 1) {
      sample[i] = i % 251
    }
    const { manifest, chunks } = chunkFileBytes({
      fileName: 'report.bin',
      mimeType: 'application/octet-stream',
      data: sample,
      chunkSize: 32_768
    })
    expect(chunks.length).toBe(5)

    const assembler = new P2pFileAssembler()
    assembler.registerManifest(manifest)
    // Tampered chunk fails SHA-256 check.
    const badBytes = Buffer.from(chunks[0].dataBase64, 'base64')
    badBytes[0] ^= 0xaa
    expect(() =>
      assembler.addChunk({ ...chunks[0], dataBase64: badBytes.toString('base64') })
    ).toThrow(/SHA-256 verification failed/i)

    let completed: CompletedPrivateFile | null = null
    for (const chunk of chunks) {
      completed = assembler.addChunk(chunk)
    }
    expect(completed).not.toBeNull()
    if (!completed) {
      throw new Error('Expected completed private file')
    }
    expect(Buffer.compare(Buffer.from(completed.data), Buffer.from(sample))).toBe(0)

    // Service-level 100 MiB relay cap enforcement.
    const hub = new MockStatelessRelayHub()
    const aliceMux = new P2pTransportMux()
    const bobMux = new P2pTransportMux()
    aliceMux.registerChannel(hub.createChannel('person:alice:dev1', 'stateless_relay'))
    bobMux.registerChannel(hub.createChannel('person:bob:dev1', 'stateless_relay'))

    const alice = new P2pPrivateService({
      localEndpointId: 'person:alice:dev1',
      store: new P2pStoreDb(),
      transportMux: aliceMux
    })
    const bob = new P2pPrivateService({
      localEndpointId: 'person:bob:dev1',
      store: new P2pStoreDb(),
      transportMux: bobMux
    })

    // > 100 MiB over stateless_relay MUST reject with FILE_REQUIRES_DIRECT_TRANSPORT.
    await expect(
      alice.sendPrivateFile({
        peerEndpointId: 'person:bob:dev1',
        fileName: 'huge-archive.tar',
        mimeType: 'application/x-tar',
        declaredTotalBytes: MAX_RELAY_FILE_BYTES + 1,
        peerBundle: bob.getPublicKeyBundle()
      })
    ).rejects.toMatchObject({
      name: 'P2pTransportError',
      code: 'FILE_REQUIRES_DIRECT_TRANSPORT'
    } satisfies Partial<P2pTransportError>)

    await expect(
      alice.sendPrivateFile({
        peerEndpointId: 'person:bob:dev1',
        fileName: 'empty-transfer.txt',
        mimeType: 'text/plain',
        declaredTotalBytes: 10,
        peerBundle: bob.getPublicKeyBundle()
      })
    ).rejects.toThrow('The file data does not match the selected file size')

    // <= 100 MiB over stateless_relay succeeds and reassembles identically on Bob.
    const relayFileRes = await alice.sendPrivateFile({
      peerEndpointId: 'person:bob:dev1',
      fileName: 'diagram.png',
      mimeType: 'image/png',
      data: sample,
      chunkSize: 32_768,
      peerBundle: bob.getPublicKeyBundle()
    })
    expect(relayFileRes.delivered).toBe(true)
    expect(relayFileRes.activeTransport).toBe('stateless_relay')
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(bob.listReceivedFiles('person:alice:dev1')).toHaveLength(1)
    expect(bob.getReceivedFile('person:other:dev1', relayFileRes.transferId)).toBeNull()
    expect(bob.getReceivedFile('person:alice:dev1', relayFileRes.transferId)?.fileSha256).toBe(
      relayFileRes.fileSha256
    )

    alice.dispose()
    bob.dispose()
  })

  it('zero-leakage spy: exchanges private messages & files over real WSS stateless relay with 0 requests to /v2/chat/*', async () => {
    const requestedUrls: string[] = []
    const keyBundles = new Map<string, Record<string, unknown>>()

    const isObj = (v: unknown): v is Record<string, unknown> =>
      typeof v === 'object' && v !== null && !Array.isArray(v)
    const spyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      requestedUrls.push(url)
      if (url.includes('/v2/chat/')) {
        throw new Error(`ZERO-LEAKAGE VIOLATION: unexpected cloud chat request to ${url}`)
      }
      const match = url.match(/\/v1\/p2p\/keys\/([^/?]+)$/)
      if (match) {
        const endpointId = decodeURIComponent(match[1])
        if (init?.method === 'PUT') {
          const parsedBody: unknown = JSON.parse(String(init.body))
          if (isObj(parsedBody)) {
            keyBundles.set(endpointId, parsedBody)
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        if (init?.method === 'GET') {
          const found = keyBundles.get(endpointId)
          if (!found) {
            return new Response(null, { status: 404 })
          }
          return new Response(JSON.stringify(found), { status: 200 })
        }
      }
      return new Response(null, { status: 404 })
    }

    // Spin up an in-process stateless WSS relay speaking the canonical knotport-relay v1 binary protocol.
    const routes = new Map<string, WebSocket>()
    const watchers = new Map<string, Set<WebSocket>>()
    const notifyWatchers = (routeHex: string, online: boolean) => {
      const set = watchers.get(routeHex)
      if (!set) {
        return
      }
      const frame = encodeRelayControlFrame({
        type: 'peer_status',
        to_route_id: routeHex,
        online
      })
      for (const sock of set) {
        if (sock.readyState === sock.OPEN) {
          sock.send(frame)
        }
      }
    }
    const wss = new WebSocketServer({ port: 0 })
    const address = wss.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const relayUrl = `ws://127.0.0.1:${port}/v1/p2p`

    wss.on('connection', (socket) => {
      const nonceBytes = new Uint8Array(32).fill(7)
      let boundRouteId: string | null = null
      socket.send(
        encodeRelayControlFrame({
          type: 'challenge',
          nonce: encodeBase64(nonceBytes)
        })
      )
      socket.on('message', (raw) => {
        const frame = decodeRelayFrame(rawWsDataToBuffer(raw))
        if (!frame) {
          return
        }
        if (frame.type === 'control') {
          const msg = frame.message
          if (msg.type === 'auth') {
            const ep = String(msg.endpoint_id)
            const pub = decodeBase64Key(String(msg.identity_ed25519_pub), 'Relay auth pub')
            const sig = new Uint8Array(Buffer.from(String(msg.signature), 'base64'))
            const ok = verifyEd25519(pub, buildRelayAuthSigningPayload(nonceBytes, ep), sig)
            if (!ok) {
              socket.send(
                encodeRelayControlFrame({ type: 'auth_failed', reason: 'Invalid signature' })
              )
              return
            }
            boundRouteId = deriveRouteId(ep, pub)
            routes.set(boundRouteId, socket)
            socket.send(
              encodeRelayControlFrame({
                type: 'auth_ok',
                route_id: boundRouteId,
                max_file_transfer_bytes: MAX_RELAY_FILE_BYTES
              })
            )
            notifyWatchers(boundRouteId, true)
            return
          }
          if (msg.type === 'check_peer' && typeof msg.to_route_id === 'string') {
            const target = msg.to_route_id
            const set = watchers.get(target) ?? new Set<WebSocket>()
            set.add(socket)
            watchers.set(target, set)
            socket.send(
              encodeRelayControlFrame({
                type: 'peer_status',
                to_route_id: target,
                online: routes.has(target)
              })
            )
            return
          }
          if (msg.type === 'ping') {
            socket.send(encodeRelayControlFrame({ type: 'pong' }))
          }
          return
        }
        if (!boundRouteId) {
          return
        }
        const dst = routes.get(frame.toRouteIdHex)
        if (!dst) {
          socket.send(
            encodeRelayControlFrame({ type: 'peer_offline', to_route_id: frame.toRouteIdHex })
          )
          return
        }
        dst.send(
          encodeRelayDataFrame(
            frame.kind === 'control' ? 'control' : 'message',
            Buffer.from(frame.toRouteIdHex, 'hex'),
            Buffer.from(boundRouteId, 'hex'),
            frame.payload
          )
        )
      })
      socket.on('close', () => {
        for (const set of watchers.values()) {
          set.delete(socket)
        }
        if (boundRouteId && routes.get(boundRouteId) === socket) {
          routes.delete(boundRouteId)
          notifyWatchers(boundRouteId, false)
        }
      })
    })

    const keyDir = new HttpP2pKeyDirectoryClient({
      baseUrl: 'https://api.knotport.test',
      fetchImpl: spyFetch
    })

    const aliceStore = new P2pStoreDb()
    const bobStore = new P2pStoreDb()
    const aliceMux = new P2pTransportMux()
    const bobMux = new P2pTransportMux()

    const alice = new P2pPrivateService({
      localEndpointId: 'person:alice:dev1',
      store: aliceStore,
      transportMux: aliceMux,
      keyDirectory: keyDir
    })
    const bob = new P2pPrivateService({
      localEndpointId: 'bot:helper:host1',
      store: bobStore,
      transportMux: bobMux,
      keyDirectory: keyDir
    })

    await alice.publishLocalKeyBundle()
    await bob.publishLocalKeyBundle()

    const aliceId = alice.getLocalIdentity()
    const bobId = bob.getLocalIdentity()
    const aliceWs = new WssStatelessRelayChannel({
      relayUrl,
      localEndpointId: aliceId.endpointId,
      identityEd25519PubBase64: aliceId.identityEd25519Pub,
      identityEd25519Priv: decodeBase64Key(aliceId.secrets.identityEd25519PrivBase64, 'Alice priv'),
      peerKeys: new P2pPeerIdentityKeys(aliceStore, keyDir)
    })
    const bobWs = new WssStatelessRelayChannel({
      relayUrl,
      localEndpointId: bobId.endpointId,
      identityEd25519PubBase64: bobId.identityEd25519Pub,
      identityEd25519Priv: decodeBase64Key(bobId.secrets.identityEd25519PrivBase64, 'Bob priv'),
      peerKeys: new P2pPeerIdentityKeys(bobStore, keyDir)
    })
    await aliceWs.connect()
    await bobWs.connect()
    aliceMux.registerChannel(aliceWs)
    bobMux.registerChannel(bobWs)

    // Send private message + private file across person <-> bot over WSS relay.
    const msgRes = await alice.sendPrivateMessage({
      peerEndpointId: 'bot:helper:host1',
      body: 'Top-secret private prompt'
    })
    expect(msgRes.delivered).toBe(true)
    expect(msgRes.activeTransport).toBe('stateless_relay')

    const fileBytes = new Uint8Array(Buffer.from('confidential-file-payload-bytes', 'utf8'))
    const fileRes = await alice.sendPrivateFile({
      peerEndpointId: 'bot:helper:host1',
      fileName: 'secret.txt',
      mimeType: 'text/plain',
      data: fileBytes,
      chunkSize: 16
    })
    expect(fileRes.delivered).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(bob.listPrivateMessages('person:alice:dev1')).toHaveLength(1)
    expect(bob.listPrivateMessages('person:alice:dev1')[0].body).toBe('Top-secret private prompt')
    const file = bob.getReceivedFile('person:alice:dev1', fileRes.transferId)
    expect(file?.data).toEqual(fileBytes)

    // Zero-leakage invariant: 0 requests to /v2/chat/*, only /v1/p2p/keys/* directory calls.
    expect(requestedUrls.filter((u) => u.includes('/v2/chat/'))).toHaveLength(0)
    expect(requestedUrls.every((u) => u.includes('/v1/p2p/keys/'))).toBe(true)

    aliceWs.close()
    bobWs.close()
    alice.dispose()
    bob.dispose()
    aliceStore.close()
    bobStore.close()
    await new Promise<void>((resolve) => wss.close(() => resolve()))
  })

  it('syncs two-sided Private mode session-open state and real-time messages over stateless relay with zero /v2/chat/* leakage', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-p2p-session-sync-'))
    tempDirs.push(dir)

    const requestedUrls: string[] = []
    const bundleStore = new Map<string, Record<string, unknown>>()
    const mockFetch: typeof fetch = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      requestedUrls.push(url)
      const endpointId = decodeURIComponent(url.split('/v1/p2p/keys/')[1] ?? '')
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        bundleStore.set(endpointId, body)
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      const existing = bundleStore.get(endpointId)
      if (!existing) {
        return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
      }
      return new Response(JSON.stringify(existing), { status: 200 })
    }

    const keyDir = new HttpP2pKeyDirectoryClient({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: mockFetch
    })

    const hub = new MockStatelessRelayHub()
    const aliceMux = new P2pTransportMux()
    const bobMux = new P2pTransportMux()
    aliceMux.registerChannel(hub.createChannel('person:alice:primary', 'stateless_relay'))
    bobMux.registerChannel(hub.createChannel('person:bob:primary', 'stateless_relay'))

    const aliceStore = new P2pStoreDb({
      dbPath: join(dir, 'alice.sqlite'),
      sealer: createP2pSecretSealer(new Uint8Array(32).fill(11))
    })
    const bobStore = new P2pStoreDb({
      dbPath: join(dir, 'bob.sqlite'),
      sealer: createP2pSecretSealer(new Uint8Array(32).fill(12))
    })

    const alice = new P2pPrivateService({
      localEndpointId: 'person:alice:primary',
      store: aliceStore,
      transportMux: aliceMux,
      keyDirectory: keyDir
    })
    const bob = new P2pPrivateService({
      localEndpointId: 'person:bob:primary',
      store: bobStore,
      transportMux: bobMux,
      keyDirectory: keyDir
    })

    await alice.publishLocalKeyBundle()
    await bob.publishLocalKeyBundle()

    const bobEvents: { kind: string; peerActive?: boolean; body?: string }[] = []
    bob.onEvent((event) => {
      if (event.kind === 'session_state') {
        bobEvents.push({ kind: event.kind, peerActive: event.peerActive })
      } else if (event.kind === 'message_received') {
        bobEvents.push({ kind: event.kind, body: event.message.body })
      }
    })

    // User A opens Private mode -> User B immediately sees peerPrivateActive = true.
    const openRes = await alice.notifySessionOpen('person:bob:primary')
    expect(openRes.delivered).toBe(true)
    expect(openRes.activeTransport).toBe('stateless_relay')
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(bob.getStatus('person:alice:primary').peerPrivateActive).toBe(true)
    expect(bobEvents).toContainEqual({ kind: 'session_state', peerActive: true })

    // User A sends an encrypted message -> User B receives real-time message_received event.
    const sendRes = await alice.sendPrivateMessage({
      peerEndpointId: 'person:bob:primary',
      body: 'Live two-sided private hello'
    })
    expect(sendRes.delivered).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(bobEvents).toContainEqual({
      kind: 'message_received',
      body: 'Live two-sided private hello'
    })
    expect(bob.listPrivateMessages('person:alice:primary')[0]?.body).toBe(
      'Live two-sided private hello'
    )

    // Zero-leakage invariant: 0 requests to /v2/chat/*
    expect(requestedUrls.filter((u) => u.includes('/v2/chat/'))).toHaveLength(0)
    expect(requestedUrls.every((u) => u.includes('/v1/p2p/keys/'))).toBe(true)

    alice.dispose()
    bob.dispose()
    aliceStore.close()
    bobStore.close()
  })
})
