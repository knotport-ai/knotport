import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pKeyDirectoryClient } from './p2p-key-directory-client'
import type { P2pStoreDb } from './p2p-store-db'

// Fetching a bundle consumes one of the peer's one-time prekeys and counts against the
// directory's per-account rate limit, so a miss is remembered briefly.
const MISS_TTL_MS = 30_000

/** Finds the Ed25519 identity key that a peer's relay route is derived from. */
export class P2pPeerIdentityKeys {
  private readonly fetched = new Map<P2pEndpointId, string>()
  private readonly missedAt = new Map<P2pEndpointId, number>()
  private readonly inFlight = new Map<P2pEndpointId, Promise<string | null>>()

  constructor(
    private readonly store: Pick<P2pStoreDb, 'getPeerIdentity'>,
    private readonly directory?: Pick<P2pKeyDirectoryClient, 'fetchKeyBundle'>
  ) {}

  /**
   * The pinned key always wins: after a key change, traffic stays on the trusted route until
   * the user accepts the new key.
   */
  getKnown(peerId: P2pEndpointId): string | null {
    return (
      this.store.getPeerIdentity(peerId)?.identityEd25519Pub ?? this.fetched.get(peerId) ?? null
    )
  }

  /** Resolves to null when the directory has no readable key; never pins or changes trust. */
  async resolve(peerId: P2pEndpointId): Promise<string | null> {
    const known = this.getKnown(peerId)
    if (known) {
      return known
    }
    const missedAt = this.missedAt.get(peerId)
    if (!this.directory || (missedAt !== undefined && Date.now() - missedAt < MISS_TTL_MS)) {
      return null
    }
    const pending = this.inFlight.get(peerId) ?? this.fetchKey(this.directory, peerId)
    this.inFlight.set(peerId, pending)
    return await pending
  }

  private async fetchKey(
    directory: Pick<P2pKeyDirectoryClient, 'fetchKeyBundle'>,
    peerId: P2pEndpointId
  ): Promise<string | null> {
    try {
      const key = (await directory.fetchKeyBundle(peerId))?.identityEd25519Pub
      if (key && Buffer.from(key, 'base64').length === 32) {
        this.fetched.set(peerId, key)
        this.missedAt.delete(peerId)
        return key
      }
    } catch (err) {
      console.warn('[p2p-relay] Failed to look up a peer identity key:', err)
    } finally {
      this.inFlight.delete(peerId)
    }
    this.missedAt.set(peerId, Date.now())
    return null
  }
}
