import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  ArtifactBlobMismatchError,
  ArtifactRegistryUnavailableError,
  createNetworkArtifactClient
} from './network-artifact-client'
import { RemoteArtifactEnvelopeWire } from '../../shared/network/artifact-envelope'
import { UcpCloudRequestError } from './ucp-cloud-client'

const AUTH = { baseUrl: 'https://cloud.example.test/', accessToken: 'session-token' }
const DIGEST = 'a'.repeat(64)

type Call = { url: string; init: RequestInit }

function fakeFetch(respond: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const call = { url: String(input), init: init ?? {} }
    calls.push(call)
    return respond(call)
  }
  return { calls, fetchImpl }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function envelope() {
  return RemoteArtifactEnvelopeWire.parse({
    schema: 'com.knotport.artifact/1',
    artifact_id: 'pdf-tools',
    version_label: '0.1.0',
    artifact_kinds: ['wasm'],
    blobs: [
      {
        role: 'module',
        logical_path: 'pdf-tools.wasm',
        sha256: DIGEST,
        media_type: 'application/wasm',
        byte_length: 3
      }
    ]
  })
}

const VERSION = {
  id: 'ver-1',
  resource_id: 'res-1',
  version_label: '0.1.0',
  manifest_digest: DIGEST,
  envelope: { schema: 'com.knotport.artifact/1' },
  lens: null,
  risk_tier: 'R2',
  risk_facts: {
    network_egress: false,
    filesystem: false,
    side_effects: false,
    sandbox_required: true
  },
  publication_state: 'published',
  publisher_signature: null,
  created_at: '2026-12-01T00:00:00Z',
  deprecated_at: null,
  blobs: []
}

describe('network artifact client', () => {
  it('sends the session bearer, refuses redirects and addresses the resource routes', async () => {
    const { calls, fetchImpl } = fakeFetch((call) => {
      if (call.url.endsWith('/blobs/uploads')) {
        return jsonResponse(201, { id: 'up-1', status: 'pending', expires_at: 'soon' })
      }
      if (call.url.endsWith('/blobs/uploads/up-1')) {
        return jsonResponse(200, { id: 'up-1', status: 'uploaded' })
      }
      return jsonResponse(200, {
        id: 'blob-1',
        sha256: DIGEST,
        media_type: 'application/wasm',
        byte_length: 3,
        scan_status: 'passed'
      })
    })
    const client = createNetworkArtifactClient(fetchImpl)
    const upload = await client.declareBlobUpload(AUTH, 'res/1', {
      sha256: DIGEST,
      media_type: 'application/wasm',
      byte_length: 3
    })
    await client.putBlobUpload(AUTH, 'res/1', upload.id, new Uint8Array([0, 97, 115]))
    const commit = await client.commitBlobUpload(AUTH, 'res/1', upload.id)

    expect(commit.scan_status).toBe('passed')
    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ['POST', 'https://cloud.example.test/v1/cloud/network/resources/res%2F1/blobs/uploads'],
      ['PUT', 'https://cloud.example.test/v1/cloud/network/resources/res%2F1/blobs/uploads/up-1'],
      [
        'POST',
        'https://cloud.example.test/v1/cloud/network/resources/res%2F1/blobs/uploads/up-1/commit'
      ]
    ])
    for (const call of calls) {
      expect(call.init.redirect).toBe('error')
      expect(new Headers(call.init.headers).get('authorization')).toBe('Bearer session-token')
    }
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      sha256: DIGEST,
      media_type: 'application/wasm',
      byte_length: 3
    })
    expect(new Headers(calls[1]?.init.headers).get('content-type')).toBe('application/octet-stream')
    expect(calls[2]?.init.body).toBeUndefined()
  })

  it('tells a new version from a replayed one', async () => {
    let status = 201
    const { fetchImpl } = fakeFetch(() => jsonResponse(status, VERSION))
    const client = createNetworkArtifactClient(fetchImpl)
    expect((await client.publishVersion(AUTH, 'res-1', envelope())).created).toBe(true)
    status = 200
    const replay = await client.publishVersion(AUTH, 'res-1', envelope())
    expect(replay.created).toBe(false)
    expect(replay.version.risk_tier).toBe('R2')
  })

  it('reports a registry without artifact routes as unavailable', async () => {
    const { fetchImpl } = fakeFetch(() => new Response('Not Found', { status: 404 }))
    const client = createNetworkArtifactClient(fetchImpl)
    await expect(client.listVersions(AUTH, 'res-1')).rejects.toBeInstanceOf(
      ArtifactRegistryUnavailableError
    )
  })

  it('keeps coded errors such as a version conflict', async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse(409, { error: { code: 'version_conflict', message: 'Label already used.' } })
    )
    const client = createNetworkArtifactClient(fetchImpl)
    const error = await client
      .publishVersion(AUTH, 'res-1', envelope())
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(UcpCloudRequestError)
    expect(error).toMatchObject({ statusCode: 409, errorCode: 'version_conflict' })
  })

  it('pages versions and reads one by label', async () => {
    const { calls, fetchImpl } = fakeFetch((call) =>
      call.url.includes('?')
        ? jsonResponse(200, { versions: [VERSION], limit: 10, offset: 5 })
        : jsonResponse(200, VERSION)
    )
    const client = createNetworkArtifactClient(fetchImpl)
    const list = await client.listVersions(AUTH, 'res-1', { limit: 10, offset: 5 })
    expect(list.versions[0]?.deprecated_at).toBeNull()
    await client.getVersion(AUTH, 'res-1', '0.1.0')
    await client.deprecateVersion(AUTH, 'res-1', 'ver-1')
    expect(calls.map((call) => call.url.replace('https://cloud.example.test', ''))).toEqual([
      '/v1/cloud/network/resources/res-1/versions?limit=10&offset=5',
      '/v1/cloud/network/resources/res-1/versions/0.1.0',
      '/v1/cloud/network/resources/res-1/versions/ver-1/deprecate'
    ])
  })

  it('accepts a pulled blob only when it hashes to the address', async () => {
    const bytes = new TextEncoder().encode('hello')
    const sha = createHash('sha256').update(bytes).digest('hex')
    const { fetchImpl } = fakeFetch(() => new Response(bytes, { status: 200 }))
    const client = createNetworkArtifactClient(fetchImpl)
    expect(new TextDecoder().decode(await client.pullBlob(AUTH, 'res-1', '0.1.0', sha))).toBe(
      'hello'
    )
    await expect(client.pullBlob(AUTH, 'res-1', '0.1.0', DIGEST)).rejects.toBeInstanceOf(
      ArtifactBlobMismatchError
    )
    await expect(client.pullBlob(AUTH, 'res-1', '0.1.0', sha, 2)).rejects.toBeInstanceOf(
      ArtifactBlobMismatchError
    )
  })
})
