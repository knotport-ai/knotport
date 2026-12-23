import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeBase64Key } from '../../shared/p2p/p2p-crypto'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import { AccountIdSchema } from '../../shared/conversations/people'
import { folderIdentity } from '../bots/team-share/bot-share-folder'
import { CollaborationWorkspaceTargets } from '../people/collaboration-workspace-targets'
import { CollaborationWorkspaceTransport } from '../people/collaboration-workspace-transport'
import { P2pPeerIdentityKeys } from './p2p-peer-identity-keys'
import { P2pPrivateService } from './p2p-private-service'
import { startStatelessRelay } from './p2p-stateless-relay.test-fixture'
import { P2pStoreDb } from './p2p-store-db'
import { P2pTransportMux } from './p2p-transport-mux'
import { WssStatelessRelayChannel } from './p2p-wss-relay-channel'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

function setup() {
  const relay = startStatelessRelay()
  cleanups.push(relay.close)
  const bundles = new Map<P2pEndpointId, EndpointKeyBundle>()
  const fetchKeyBundle = vi.fn(async (id: P2pEndpointId) => bundles.get(id) ?? null)
  const keyDirectory = {
    publishKeyBundle: async () => {},
    fetchKeyBundle,
    deleteKeyBundle: async () => {},
    listAccountKeyBundles: async () => []
  }
  const createPeer = (accountId: string) => {
    const store = new P2pStoreDb()
    const transportMux = new P2pTransportMux()
    const service = new P2pPrivateService({
      localEndpointId: `person:${accountId}:primary`,
      store,
      transportMux,
      keyDirectory
    })
    const identity = service.getLocalIdentity()
    const channel = new WssStatelessRelayChannel({
      relayUrl: relay.relayUrl,
      localEndpointId: identity.endpointId,
      identityEd25519PubBase64: identity.identityEd25519Pub,
      identityEd25519Priv: decodeBase64Key(identity.secrets.identityEd25519PrivBase64, 'priv'),
      peerKeys: new P2pPeerIdentityKeys(store, keyDirectory)
    })
    transportMux.registerChannel(channel)
    cleanups.push(() => {
      channel.close()
      service.dispose()
      store.close()
    })
    return {
      id: identity.endpointId,
      store,
      service,
      channel,
      publish: () => bundles.set(identity.endpointId, service.getPublicKeyBundle())
    }
  }
  return { createPeer, fetchKeyBundle }
}

// Unique accounts keep runs against a shared external relay independent.
const account = (name: string) => `${name}_${randomUUID().slice(0, 8)}`

describe('relay routing by identity key', () => {
  it('finds an unpinned peer through the key directory without pinning it', async () => {
    const warn = vi.spyOn(console, 'warn')
    const { createPeer, fetchKeyBundle } = setup()
    const alice = createPeer(account('alice'))
    const bob = createPeer(account('bob'))
    bob.publish()
    await alice.channel.connect()
    expect(await alice.channel.checkPeerOnline(bob.id)).toBe(false)

    await bob.channel.connect()
    expect(await alice.channel.checkPeerOnline(bob.id)).toBe(true)
    expect(fetchKeyBundle).toHaveBeenCalledTimes(1)
    expect(alice.store.getPeerIdentity(bob.id)).toBeNull()
    // The relay confirmed the route each side derived for itself.
    expect(warn).not.toHaveBeenCalled()

    const sent = await alice.service.sendPrivateMessage({ peerEndpointId: bob.id, body: 'hello' })
    expect(sent).toMatchObject({ delivered: true, activeTransport: 'stateless_relay' })
    await vi.waitFor(() => {
      expect(bob.service.listPrivateMessages(alice.id).map((m) => m.body)).toEqual(['hello'])
    })
    // Bob learned Alice's key from the message itself, so replying needs no directory entry.
    const reply = await bob.service.sendPrivateMessage({ peerEndpointId: alice.id, body: 'hi' })
    expect(reply.delivered).toBe(true)
  })

  it('reports a peer without a published key as offline', async () => {
    const { createPeer, fetchKeyBundle } = setup()
    const alice = createPeer(account('alice'))
    const bob = createPeer(account('bob'))
    await alice.channel.connect()
    await bob.channel.connect()

    expect((await alice.service.getStatusLive(bob.id)).activeTransport).toBe('offline_queued')
    expect((await alice.service.getStatusLive(bob.id)).activeTransport).toBe('offline_queued')
    expect(fetchKeyBundle).toHaveBeenCalledTimes(1)
  })

  it('watches a peer requested before the relay connected', async () => {
    const { createPeer } = setup()
    const alice = createPeer(account('alice'))
    const bob = createPeer(account('bob'))
    bob.publish()
    await bob.channel.connect()
    const online = vi.fn()
    alice.channel.onPeerOnline(online)

    expect(await alice.channel.checkPeerOnline(bob.id)).toBe(false)
    await alice.channel.connect()
    await vi.waitFor(() => expect(online).toHaveBeenCalledWith(bob.id))
  })

  it('keeps using the pinned key until the user accepts a new one', async () => {
    const { createPeer } = setup()
    const alice = createPeer(account('alice'))
    const bobAccount = account('bob')
    const oldBob = createPeer(bobAccount)
    oldBob.publish()
    await alice.channel.connect()
    await oldBob.channel.connect()
    await alice.service.sendPrivateMessage({ peerEndpointId: oldBob.id, body: 'before' })
    oldBob.channel.close()

    const newBob = createPeer(bobAccount)
    newBob.publish()
    await newBob.channel.connect()
    expect(await alice.channel.checkPeerOnline(newBob.id)).toBe(false)

    const pinned = alice.store.getPeerIdentity(newBob.id)
    if (!pinned) {
      throw new Error('Expected a pinned key')
    }
    const identity = newBob.service.getLocalIdentity()
    alice.store.upsertPeerIdentity({
      ...pinned,
      trustState: 'KEY_CHANGED',
      observedNewEd25519Pub: identity.identityEd25519Pub
    })
    alice.service.verifyPeerKey(newBob.id, {
      acceptKeyChange: true,
      newIdentityX25519Pub: identity.identityX25519Pub
    })
    expect(await alice.channel.checkPeerOnline(newBob.id)).toBe(true)
  })

  it('serves a scoped folder share over the relay', async () => {
    const { createPeer } = setup()
    const ownerAccount = AccountIdSchema.parse(account('acct_owner'))
    const guestAccount = AccountIdSchema.parse(account('acct_guest'))
    const owner = createPeer(ownerAccount)
    const guest = createPeer(guestAccount)
    owner.publish()
    guest.publish()
    await owner.channel.connect()
    await guest.channel.connect()

    const folder = await mkdtemp(join(tmpdir(), 'p2p-folder-share-'))
    cleanups.push(() => rm(folder, { recursive: true, force: true }))
    await writeFile(join(folder, 'notes.md'), 'shared notes')
    const identity = (await folderIdentity(folder)) ?? ''
    const checkCollaborationShare = vi.fn(async () => ({ status: 'ok' }))
    const targets = new CollaborationWorkspaceTargets(
      () => folder,
      () => null,
      { registerCollaborationWorkspace: vi.fn() }
    )
    vi.spyOn(targets, 'resolve').mockResolvedValue({
      selector: 'id:shared',
      path: folder,
      identity
    })
    const createTransport = (accountId: typeof ownerAccount) =>
      new CollaborationWorkspaceTransport(
        () => accountId,
        async (call) => ({
          status: 'ok',
          value: await call({ baseUrl: 'https://example.test', accessToken: 'fixture-auth' })
        }),
        { checkCollaborationShare, recordCollaborationOutput: vi.fn() },
        targets,
        () => ({
          readFileExplorerDir: async () =>
            (await readdir(folder)).map((name) => ({ name, isDirectory: false, isSymlink: false })),
          readMobileFile: async (worktree, relativePath) => {
            const content = await readFile(join(folder, relativePath), 'utf8')
            const byteLength = Buffer.byteLength(content)
            return { worktree, relativePath, content, byteLength, truncated: false }
          },
          writeFileExplorerFile: vi.fn()
        })
      )
    const ownerTransport = createTransport(ownerAccount)
    const guestTransport = createTransport(guestAccount)
    ownerTransport.bind(owner.service)
    guestTransport.bind(guest.service)

    const shareId = randomUUID()
    const targetId = randomUUID()
    expect(
      await guestTransport.call(owner.id, shareId, targetId, 'workspace', {
        action: 'list',
        path: ''
      })
    ).toEqual({ kind: 'entries', entries: [{ name: 'notes.md', directory: false }] })
    expect(
      await guestTransport.call(owner.id, shareId, targetId, 'workspace', {
        action: 'read',
        path: 'notes.md'
      })
    ).toMatchObject({ kind: 'text', text: 'shared notes' })
    expect(checkCollaborationShare).toHaveBeenCalledWith(
      expect.anything(),
      ownerAccount,
      expect.objectContaining({ recipientAccountId: guestAccount, shareId, targetId }),
      expect.any(Function)
    )
  })
})

describe('peer identity key lookup', () => {
  const peerId: P2pEndpointId = 'person:acct_b:primary'

  it('shares one directory request and retries a miss only after a pause', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const key = Buffer.alloc(32, 7).toString('base64')
    const fetchKeyBundle = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ identityEd25519Pub: key })
    const keys = new P2pPeerIdentityKeys({ getPeerIdentity: () => null }, { fetchKeyBundle })

    expect(await Promise.all([keys.resolve(peerId), keys.resolve(peerId)])).toEqual([null, null])
    expect(await keys.resolve(peerId)).toBeNull()
    expect(fetchKeyBundle).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(30_000)
    expect(await keys.resolve(peerId)).toBe(key)
    expect(keys.getKnown(peerId)).toBe(key)
    expect(fetchKeyBundle).toHaveBeenCalledTimes(2)
  })
})
