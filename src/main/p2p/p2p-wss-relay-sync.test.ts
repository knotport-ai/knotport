import { describe, expect, it, vi } from 'vitest'
import { decodeBase64Key } from '../../shared/p2p/p2p-crypto'
import type { P2pActiveTransport } from '../../shared/p2p/p2p-wire'
import { HttpP2pKeyDirectoryClient } from './p2p-key-directory-client'
import { P2pPeerIdentityKeys } from './p2p-peer-identity-keys'
import { P2pPrivateService } from './p2p-private-service'
import { startStatelessRelay } from './p2p-stateless-relay.test-fixture'
import { resolveP2pRelayUrl } from './p2p-runtime'
import { P2pStoreDb } from './p2p-store-db'
import { P2pTransportMux } from './p2p-transport-mux'
import { WssStatelessRelayChannel } from './p2p-wss-relay-channel'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

describe('WssStatelessRelayChannel live presence and 2-way Private mode sync', () => {
  it('detects live online/offline relay presence via CheckPeer, syncs Private mode ON/OFF 2-way, and resolves /v1/p2p relay URLs', async () => {
    expect(resolveP2pRelayUrl('http://127.0.0.1:27081', {})).toBe('ws://127.0.0.1:27081/v1/p2p')
    expect(resolveP2pRelayUrl('https://api.knotport.com', {})).toBe('wss://api.knotport.com/v1/p2p')
    expect(
      resolveP2pRelayUrl('http://127.0.0.1:27081', {
        KNOTPORT_P2P_RELAY_URL: 'ws://127.0.0.1:9999/v1/p2p'
      })
    ).toBe('ws://127.0.0.1:9999/v1/p2p')

    const keyBundles = new Map<string, Record<string, unknown>>()
    const strictKeyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      const match = url.match(/\/v1\/p2p\/keys\/([^/?]+)$/)
      if (!match) {
        return new Response(null, { status: 404 })
      }
      const endpointId = decodeURIComponent(match[1])
      if (init?.method === 'PUT') {
        const parsed: unknown = JSON.parse(String(init.body ?? '{}'))
        expect(isRecord(parsed)).toBe(true)
        if (!isRecord(parsed)) {
          return new Response(null, { status: 400 })
        }
        // Enforce server's deny_unknown_fields contract: endpoint_id must NOT be in body,
        // and one_time_prekeys must use integer opk_id + opk_pub.
        expect('endpoint_id' in parsed).toBe(false)
        expect(parsed.endpoint_kind).toBe('person')
        const opks = Array.isArray(parsed.one_time_prekeys)
          ? parsed.one_time_prekeys.filter(isRecord)
          : []
        expect(opks.length).toBeGreaterThan(0)
        expect(typeof opks[0]?.opk_id).toBe('number')
        expect(typeof opks[0]?.opk_pub).toBe('string')
        keyBundles.set(endpointId, { ...parsed, endpoint_id: endpointId, one_time_prekey: opks[0] })
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      const stored = keyBundles.get(endpointId)
      if (!stored) {
        return new Response(null, { status: 404 })
      }
      return new Response(JSON.stringify(stored), { status: 200 })
    }

    const relayServer = startStatelessRelay()
    const { relayUrl } = relayServer
    const keyDir = new HttpP2pKeyDirectoryClient({
      baseUrl: 'http://127.0.0.1:27081',
      fetchImpl: strictKeyFetch
    })

    const aliceMux = new P2pTransportMux()
    const bobMux = new P2pTransportMux()
    const aliceStore = new P2pStoreDb()
    const bobStore = new P2pStoreDb()
    const alice = new P2pPrivateService({
      localEndpointId: 'person:acct_a:primary',
      store: aliceStore,
      transportMux: aliceMux,
      keyDirectory: keyDir,
      relayHints: [relayUrl]
    })
    const bob = new P2pPrivateService({
      localEndpointId: 'person:acct_b:primary',
      store: bobStore,
      transportMux: bobMux,
      keyDirectory: keyDir,
      relayHints: [relayUrl]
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
    aliceMux.registerChannel(aliceWs)
    await aliceWs.connect()

    const beforeBobConnect = await alice.getStatusLive('person:acct_b:primary')
    expect(beforeBobConnect.activeTransport).toBe('offline_queued')

    const aliceStatusEvents: { online: boolean; activeTransport: P2pActiveTransport }[] = []
    alice.onEvent((ev) => {
      if (ev.kind === 'peer_status' && ev.peerEndpointId === 'person:acct_b:primary') {
        aliceStatusEvents.push({ online: ev.online, activeTransport: ev.activeTransport })
      }
    })

    const bobWs = new WssStatelessRelayChannel({
      relayUrl,
      localEndpointId: bobId.endpointId,
      identityEd25519PubBase64: bobId.identityEd25519Pub,
      identityEd25519Priv: decodeBase64Key(bobId.secrets.identityEd25519PrivBase64, 'Bob priv'),
      peerKeys: new P2pPeerIdentityKeys(bobStore, keyDir)
    })
    bobMux.registerChannel(bobWs)
    await bobWs.connect()

    await vi.waitFor(() => {
      expect(aliceStatusEvents).toContainEqual({
        online: true,
        activeTransport: 'stateless_relay'
      })
    })
    expect((await alice.getStatusLive('person:acct_b:primary')).activeTransport).toBe(
      'stateless_relay'
    )

    const bobStates: boolean[] = []
    const aliceStates: boolean[] = []
    bob.onEvent((ev) => {
      if (ev.kind === 'session_state' && ev.peerEndpointId === 'person:acct_a:primary') {
        bobStates.push(ev.peerActive)
      }
    })
    alice.onEvent((ev) => {
      if (ev.kind === 'session_state' && ev.peerEndpointId === 'person:acct_b:primary') {
        aliceStates.push(ev.peerActive)
      }
    })

    const openRes = await alice.notifySessionState({
      peerEndpointId: 'person:acct_b:primary',
      active: true
    })
    expect(openRes.delivered).toBe(true)
    expect(openRes.activeTransport).toBe('stateless_relay')
    await vi.waitFor(() => {
      expect(bobStates).toEqual([true])
    })
    expect(bob.getStatus('person:acct_a:primary').peerPrivateActive).toBe(true)

    const closeRes = await bob.notifySessionState({
      peerEndpointId: 'person:acct_a:primary',
      active: false
    })
    expect(closeRes.delivered).toBe(true)
    await vi.waitFor(() => {
      expect(aliceStates).toEqual([false])
    })

    bobWs.close()
    await vi.waitFor(() => {
      expect(alice.getStatus('person:acct_b:primary').activeTransport).toBe('offline_queued')
      expect(aliceStatusEvents).toContainEqual({
        online: false,
        activeTransport: 'offline_queued'
      })
    })

    aliceWs.close()
    alice.dispose()
    bob.dispose()
    await relayServer.close()
  })
})
