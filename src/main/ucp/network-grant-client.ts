// Client for grants under `/v1/cloud/network/grants`: list and read, exchange a short-lived grant
// bearer, pause, resume, revoke, invoke under a grant, and pull a pinned blob with the grant
// bearer. The bearer is passed in per call and never stored by this client.
import { createHash } from 'node:crypto'
import {
  GrantInvocationReceiptWire,
  GrantTokenWire,
  NetworkGrantPageWire,
  NetworkGrantWire,
  type GrantInvocationReceipt,
  type GrantRole,
  type GrantToken,
  type NetworkGrant,
  type NetworkGrantPage
} from '../../shared/network/network-grant-wire'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import { ArtifactBlobMismatchError } from './network-artifact-client'
import {
  NETWORK_ROUTES,
  createNetworkRequest,
  enc,
  query,
  readJsonBody,
  unwrapObject
} from './network-cloud-request'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'

const BLOB_TIMEOUT_MS = 120_000
export const MAX_GRANT_BLOB_BYTES = 25 * 1024 * 1024

export type GrantListQuery = {
  role?: GrantRole
  resourceId?: string
  status?: string
  limit?: number
  offset?: number
}

export type GrantInvokeBody = { operation_id: string; input: Record<string, unknown> }

/** Grant-bearer auth: the API base and a token from `exchangeToken`, nothing else. */
export type GrantBearerAuth = { baseUrl: string; accessToken: string }

export function createNetworkGrantClient(fetchImpl: typeof globalThis.fetch = globalThis.fetch) {
  const request = createNetworkRequest(fetchImpl)
  const grant = (grantId: string): string => `${NETWORK_ROUTES}/grants/${enc(grantId)}`
  const parseGrant = async (response: Response): Promise<NetworkGrant> =>
    NetworkGrantWire.parse(unwrapObject(await readJsonBody(response), 'grant'))

  return {
    list: async (auth: UcpCloudCallAuth, q: GrantListQuery = {}): Promise<NetworkGrantPage> =>
      NetworkGrantPageWire.parse(
        await readJsonBody(
          await request(
            auth,
            'GET',
            `${NETWORK_ROUTES}/grants${query({
              role: q.role,
              resource_id: q.resourceId,
              status: q.status,
              limit: q.limit,
              offset: q.offset
            })}`
          )
        )
      ),

    get: async (auth: UcpCloudCallAuth, grantId: string): Promise<NetworkGrant> =>
      parseGrant(await request(auth, 'GET', grant(grantId))),

    /** A short-lived bearer for the grantee's account; keep it in memory only. */
    exchangeToken: async (auth: UcpCloudCallAuth, grantId: string): Promise<GrantToken> =>
      GrantTokenWire.parse(
        await readJsonBody(await request(auth, 'POST', `${grant(grantId)}/token`))
      ),

    pause: async (auth: UcpCloudCallAuth, grantId: string): Promise<NetworkGrant> =>
      parseGrant(await request(auth, 'POST', `${grant(grantId)}/pause`)),

    resume: async (auth: UcpCloudCallAuth, grantId: string): Promise<NetworkGrant> =>
      parseGrant(await request(auth, 'POST', `${grant(grantId)}/resume`)),

    revoke: async (
      auth: UcpCloudCallAuth,
      grantId: string,
      reason?: string
    ): Promise<NetworkGrant> =>
      parseGrant(
        await request(auth, 'POST', `${grant(grantId)}/revoke`, {
          json: reason ? { reason } : {}
        })
      ),

    /** Admission and metering of one call; a replayed idempotency key returns the first receipt. */
    invoke: async (
      auth: UcpCloudCallAuth,
      grantId: string,
      body: GrantInvokeBody,
      idempotencyKey: string
    ): Promise<GrantInvocationReceipt> =>
      GrantInvocationReceiptWire.parse(
        await readJsonBody(
          await request(auth, 'POST', `${grant(grantId)}/invoke`, {
            json: body,
            headers: { 'idempotency-key': idempotencyKey }
          })
        )
      ),

    /** A pinned blob's bytes over the grant bearer, refused unless they hash to `sha256`. */
    pullBlob: async (
      auth: GrantBearerAuth,
      resourceId: string,
      versionRef: string,
      sha256: string,
      maxBytes = MAX_GRANT_BLOB_BYTES
    ): Promise<Uint8Array> => {
      const response = await request(
        auth,
        'GET',
        `${NETWORK_ROUTES}/resources/${enc(resourceId)}/versions/${enc(versionRef)}/blobs/${enc(sha256)}`,
        { headers: { accept: 'application/octet-stream' }, timeoutMs: BLOB_TIMEOUT_MS }
      )
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > maxBytes) {
        await cancelUnreadResponseBody(response)
        throw new ArtifactBlobMismatchError('The blob is larger than the version declares.')
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength > maxBytes) {
        throw new ArtifactBlobMismatchError('The blob is larger than the version declares.')
      }
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
        throw new ArtifactBlobMismatchError('The blob does not match its SHA-256.')
      }
      return bytes
    }
  }
}

export type NetworkGrantClient = ReturnType<typeof createNetworkGrantClient>
