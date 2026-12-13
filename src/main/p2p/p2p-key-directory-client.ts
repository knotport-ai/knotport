import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { EndpointKeyBundle, OneTimePreKeyPublic } from '../../shared/p2p/p2p-x3dh'
import { parseNumericOpkId } from './p2p-session-handshake'

export type PublishKeyBundleInput = {
  endpointId: P2pEndpointId
  identityEd25519Pub: string
  identityX25519Pub: string
  signedPreKeyId: number
  signedPreKeyPub: string
  signedPreKeySig: string
  oneTimePreKeys: OneTimePreKeyPublic[]
  relayHints: string[]
}

export type P2pKeyDirectoryClientOptions = {
  baseUrl: string
  getAuthToken?: () => Promise<string | null> | string | null
  fetchImpl?: typeof fetch
}

export type P2pKeyDirectoryClient = {
  publishKeyBundle(bundle: PublishKeyBundleInput): Promise<void>
  fetchKeyBundle(endpointId: P2pEndpointId): Promise<EndpointKeyBundle | null>
  deleteKeyBundle(endpointId: P2pEndpointId): Promise<void>
  listAccountKeyBundles(accountId: string): Promise<EndpointKeyBundle[]>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * HTTP client for knotport-server's PR 1 Endpoint Key Directory (`/v1/p2p/keys/*`).
 * Strictly exchanges public key bundles and relay hints only — never touches `/v2/chat/*`.
 */
export class HttpP2pKeyDirectoryClient implements P2pKeyDirectoryClient {
  private readonly baseUrl: string
  private readonly getAuthToken?: () => Promise<string | null> | string | null
  private readonly fetchImpl: typeof fetch

  constructor(options: P2pKeyDirectoryClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.getAuthToken = options.getAuthToken
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  private async buildHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json'
    }
    const token = this.getAuthToken ? await this.getAuthToken() : null
    if (token) {
      headers.authorization = `Bearer ${token}`
    }
    return headers
  }

  async publishKeyBundle(bundle: PublishKeyBundleInput): Promise<void> {
    const parsed = parseP2pEndpointId(bundle.endpointId)
    const url = `${this.baseUrl}/v1/p2p/keys/${encodeURIComponent(parsed.canonical)}`
    const oneTimePreKeys = bundle.oneTimePreKeys.flatMap((opk, index) => {
      const numericId = parseNumericOpkId(opk.id) ?? index + 1
      return [{ opk_id: numericId, opk_pub: opk.publicKeyBase64 }]
    })
    const response = await this.fetchImpl(url, {
      method: 'PUT',
      headers: await this.buildHeaders(),
      body: JSON.stringify({
        endpoint_kind: parsed.kind,
        identity_ed25519_pub: bundle.identityEd25519Pub,
        identity_x25519_pub: bundle.identityX25519Pub,
        signed_prekey_id: bundle.signedPreKeyId,
        signed_prekey_pub: bundle.signedPreKeyPub,
        signed_prekey_sig: bundle.signedPreKeySig,
        one_time_prekeys: oneTimePreKeys,
        relay_hints: bundle.relayHints
      })
    })
    if (!response.ok) {
      throw new Error(`Failed to publish P2P key bundle (${response.status})`)
    }
  }

  async fetchKeyBundle(endpointId: P2pEndpointId): Promise<EndpointKeyBundle | null> {
    const { canonical } = parseP2pEndpointId(endpointId)
    const url = `${this.baseUrl}/v1/p2p/keys/${encodeURIComponent(canonical)}`
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: await this.buildHeaders()
    })
    if (response.status === 404) {
      return null
    }
    if (!response.ok) {
      throw new Error(`Failed to fetch P2P key bundle (${response.status})`)
    }
    const raw: unknown = await response.json()
    if (!isRecord(raw)) {
      throw new Error('Invalid key bundle JSON response')
    }
    return normalizeKeyBundleResponse(raw, canonical)
  }

  async deleteKeyBundle(endpointId: P2pEndpointId): Promise<void> {
    const { canonical } = parseP2pEndpointId(endpointId)
    const url = `${this.baseUrl}/v1/p2p/keys/${encodeURIComponent(canonical)}`
    const response = await this.fetchImpl(url, {
      method: 'DELETE',
      headers: await this.buildHeaders()
    })
    if (!response.ok && response.status !== 404) {
      throw new Error(`Failed to delete P2P key bundle (${response.status})`)
    }
  }

  async listAccountKeyBundles(accountId: string): Promise<EndpointKeyBundle[]> {
    const url = `${this.baseUrl}/v1/p2p/keys/account/${encodeURIComponent(accountId)}`
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: await this.buildHeaders()
    })
    if (!response.ok) {
      throw new Error(`Failed to list account P2P key bundles (${response.status})`)
    }
    const raw: unknown = await response.json()
    if (!isRecord(raw) || !Array.isArray(raw.bundles)) {
      return []
    }
    return raw.bundles.filter(isRecord).map((item) => normalizeKeyBundleResponse(item))
  }
}

function normalizeKeyBundleResponse(
  raw: Record<string, unknown>,
  fallbackEndpointId?: P2pEndpointId
): EndpointKeyBundle {
  const endpointRaw = String(raw.endpoint_id ?? raw.endpointId ?? fallbackEndpointId ?? '')
  const { canonical } = parseP2pEndpointId(endpointRaw)
  const opkCandidate = raw.one_time_prekey ?? raw.oneTimePreKey
  const opkRaw = isRecord(opkCandidate) ? opkCandidate : undefined
  const hintsCandidate = raw.relay_hints ?? raw.relayHints
  const opkIdRaw = opkRaw ? (opkRaw.opk_id ?? opkRaw.id) : undefined
  const opkPubRaw = opkRaw
    ? (opkRaw.opk_pub ?? opkRaw.public_key_base64 ?? opkRaw.publicKeyBase64)
    : undefined

  return {
    endpointId: canonical,
    identityEd25519Pub: String(raw.identity_ed25519_pub ?? raw.identityEd25519Pub ?? ''),
    identityX25519Pub: String(raw.identity_x25519_pub ?? raw.identityX25519Pub ?? ''),
    signedPreKeyId: Number(raw.signed_prekey_id ?? raw.signedPreKeyId ?? 1),
    signedPreKeyPub: String(raw.signed_prekey_pub ?? raw.signedPreKeyPub ?? ''),
    signedPreKeySig: String(raw.signed_prekey_sig ?? raw.signedPreKeySig ?? ''),
    oneTimePreKey:
      opkIdRaw !== undefined && typeof opkPubRaw === 'string' && opkPubRaw.length > 0
        ? {
            id: String(opkIdRaw),
            publicKeyBase64: opkPubRaw
          }
        : undefined,
    relayHints: Array.isArray(hintsCandidate) ? hintsCandidate.map(String) : [],
    updatedAt: String(raw.updated_at ?? raw.updatedAt ?? new Date().toISOString())
  }
}
