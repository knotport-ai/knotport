// Client for the Knotport Network artifact registry under `/v1/cloud/network/resources/:id`:
// declare, upload and commit content-addressed blobs, publish immutable versions, list and read
// them, pull a blob back (checked against its SHA-256) and deprecate a version. A registry that
// predates these routes answers 404 with no error code, which surfaces as `unavailable`.
import { createHash } from 'node:crypto'
import { parseServiceError, parseServiceErrorMessage } from '../../shared/conversations/people-wire'
import type { ArtifactEnvelope } from '../../shared/network/artifact-envelope'
import {
  ArtifactBlobCommitWire,
  ArtifactUploadWire,
  ArtifactVersionListWire,
  ArtifactVersionWire,
  type ArtifactBlobCommit,
  type ArtifactUpload,
  type ArtifactVersion,
  type ArtifactVersionList
} from '../../shared/network/artifact-registry-wire'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'
import { UcpCloudRequestError } from './ucp-cloud-client'

const REQUEST_TIMEOUT_MS = 15_000
const UPLOAD_TIMEOUT_MS = 120_000
const enc = encodeURIComponent

/** The registry answered 404 without an error code: it does not have artifact routes yet. */
export class ArtifactRegistryUnavailableError extends Error {
  constructor() {
    super('This Knotport Network server does not host artifact versions yet.')
    this.name = 'ArtifactRegistryUnavailableError'
  }
}

export class ArtifactBlobMismatchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArtifactBlobMismatchError'
  }
}

type Body = { readonly json: unknown } | { readonly bytes: Uint8Array } | undefined

async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return response.json().catch(() => null)
}

export type NetworkArtifactClient = ReturnType<typeof createNetworkArtifactClient>

export function createNetworkArtifactClient(fetchImpl: typeof globalThis.fetch = globalThis.fetch) {
  async function request(
    auth: UcpCloudCallAuth,
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: Body,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<Response> {
    const headers: Record<string, string> = {}
    if (auth.accessToken) {
      headers.authorization = `Bearer ${auth.accessToken}`
    }
    let payload: BodyInit | undefined
    if (body && 'json' in body) {
      headers['content-type'] = 'application/json'
      payload = JSON.stringify(body.json)
    } else if (body) {
      headers['content-type'] = 'application/octet-stream'
      payload = new Blob([new Uint8Array(body.bytes)])
    }
    const response = await fetchImpl(`${auth.baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers,
      ...(payload !== undefined ? { body: payload } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (!response.ok) {
      const raw = await readJson(response)
      const { code, retryAfterSeconds } = parseServiceError(raw)
      if (response.status === 404 && !code) {
        throw new ArtifactRegistryUnavailableError()
      }
      throw new UcpCloudRequestError(
        response.status,
        code ?? undefined,
        retryAfterSeconds ?? null,
        parseServiceErrorMessage(raw)
      )
    }
    return response
  }

  const base = (resourceId: string): string => `/v1/cloud/network/resources/${enc(resourceId)}`
  const json = async (response: Response): Promise<unknown> => readJson(response)

  return {
    declareBlobUpload: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      blob: { sha256: string; media_type: string; byte_length: number }
    ): Promise<ArtifactUpload> =>
      ArtifactUploadWire.parse(
        await json(await request(auth, 'POST', `${base(resourceId)}/blobs/uploads`, { json: blob }))
      ),

    putBlobUpload: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      uploadId: string,
      bytes: Uint8Array
    ): Promise<ArtifactUpload> =>
      ArtifactUploadWire.parse(
        await json(
          await request(
            auth,
            'PUT',
            `${base(resourceId)}/blobs/uploads/${enc(uploadId)}`,
            { bytes },
            UPLOAD_TIMEOUT_MS
          )
        )
      ),

    commitBlobUpload: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      uploadId: string
    ): Promise<ArtifactBlobCommit> =>
      ArtifactBlobCommitWire.parse(
        await json(
          await request(auth, 'POST', `${base(resourceId)}/blobs/uploads/${enc(uploadId)}/commit`)
        )
      ),

    /** Publishes an immutable version; `created` is false when the registry replayed an equal one. */
    publishVersion: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      envelope: ArtifactEnvelope
    ): Promise<{ version: ArtifactVersion; created: boolean }> => {
      const response = await request(auth, 'POST', `${base(resourceId)}/versions`, {
        json: envelope
      })
      return {
        version: ArtifactVersionWire.parse(await json(response)),
        created: response.status === 201
      }
    },

    listVersions: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      page: { limit?: number; offset?: number } = {}
    ): Promise<ArtifactVersionList> => {
      const params = new URLSearchParams()
      if (page.limit !== undefined) {
        params.set('limit', String(page.limit))
      }
      if (page.offset !== undefined) {
        params.set('offset', String(page.offset))
      }
      const qs = params.size > 0 ? `?${params.toString()}` : ''
      return ArtifactVersionListWire.parse(
        await json(await request(auth, 'GET', `${base(resourceId)}/versions${qs}`))
      )
    },

    /** One version by its exact label or manifest digest. */
    getVersion: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      versionRef: string
    ): Promise<ArtifactVersion> =>
      ArtifactVersionWire.parse(
        await json(await request(auth, 'GET', `${base(resourceId)}/versions/${enc(versionRef)}`))
      ),

    deprecateVersion: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      versionId: string
    ): Promise<ArtifactVersion> =>
      ArtifactVersionWire.parse(
        await json(
          await request(auth, 'POST', `${base(resourceId)}/versions/${enc(versionId)}/deprecate`)
        )
      ),

    /** A blob's bytes, refused unless they hash to the SHA-256 asked for and fit `maxBytes`. */
    pullBlob: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      versionRef: string,
      sha256: string,
      maxBytes = 25 * 1024 * 1024
    ): Promise<Uint8Array> => {
      const response = await request(
        auth,
        'GET',
        `${base(resourceId)}/versions/${enc(versionRef)}/blobs/${enc(sha256)}`,
        undefined,
        UPLOAD_TIMEOUT_MS
      )
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > maxBytes) {
        await cancelUnreadResponseBody(response)
        throw new ArtifactBlobMismatchError('The blob is larger than allowed.')
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength > maxBytes) {
        throw new ArtifactBlobMismatchError('The blob is larger than allowed.')
      }
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
        throw new ArtifactBlobMismatchError('The blob does not match its SHA-256.')
      }
      return bytes
    }
  }
}
