import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildWasmModule,
  writeArtifactFiles
} from '../network/extractors/artifact-files.test-fixture'
import {
  ArtifactPreflightBlockedError,
  artifactResourcePayload,
  createNetworkArtifactService
} from './network-artifact-service'
import type { UcpCloudClient } from './ucp-cloud-client'

const AUTH = { baseUrl: 'https://cloud.example.test', accessToken: 'session' }
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

async function wasmFolder(extra: Record<string, string | Uint8Array> = {}) {
  const fixture = await writeArtifactFiles({
    'pdf-tools/pdf-tools.wasm': buildWasmModule({ exports: ['convert'] }),
    ...extra
  })
  cleanups.push(fixture.cleanup)
  return `${fixture.root}/pdf-tools`
}

function fakeCloud(published: unknown[]) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the service calls only publishResource.
  return {
    publishResource: async (_auth: unknown, payload: { resource_slug: string; title: string }) => {
      published.push(payload)
      return { resource_id: 'res-1', resource_slug: payload.resource_slug, title: payload.title }
    }
  } as unknown as UcpCloudClient
}

function registryFetch(options: { versionsMissing?: boolean } = {}) {
  const calls: string[] = []
  const bodies: Record<string, unknown>[] = []
  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push(`${init?.method} ${url.pathname}`)
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' }
      })
    if (options.versionsMissing) {
      return new Response('Not Found', { status: 404 })
    }
    if (url.pathname.endsWith('/blobs/uploads')) {
      bodies.push(JSON.parse(String(init?.body)))
      return json(201, { id: `up-${bodies.length}`, status: 'pending' })
    }
    if (url.pathname.endsWith('/commit')) {
      const declared = bodies.at(-1)
      return json(200, {
        id: '0193b6a4-7c2e-7000-8000-000000000001',
        ...declared,
        scan_status: 'passed'
      })
    }
    if (init?.method === 'PUT') {
      return json(200, { id: 'up', status: 'uploaded' })
    }
    const envelope: Record<string, unknown> = JSON.parse(String(init?.body))
    bodies.push(envelope)
    return json(201, {
      id: 'ver-1',
      resource_id: 'res-1',
      version_label: envelope.version_label,
      manifest_digest: 'b'.repeat(64),
      envelope,
      risk_tier: 'R2',
      risk_facts: {
        network_egress: false,
        filesystem: false,
        side_effects: false,
        sandbox_required: true
      },
      publication_state: 'published',
      created_at: '2026-12-01T00:00:00Z',
      blobs: []
    })
  }
  return { calls, bodies, fetchImpl }
}

describe('network artifact service', () => {
  it('previews and dry-runs with no title or summary and sends nothing', async () => {
    const path = await wasmFolder()
    const registry = registryFetch()
    const published: unknown[] = []
    const service = createNetworkArtifactService({
      cloud: fakeCloud(published),
      resolveAuth: async () => {
        throw new Error('not signed in')
      },
      fetchImpl: registry.fetchImpl
    })
    const outcome = await service.publish({ target: { kind: 'path', path }, dryRun: true })
    expect(outcome.status).toBe('dry_run')
    expect(outcome.envelope.artifact_kinds).toEqual(['wasm'])
    expect(outcome.risk.tier).toBe('R2')
    expect(outcome.preflight.ok).toBe(true)
    expect(registry.calls).toEqual([])
    expect(published).toEqual([])
  })

  it('stops before the network when the preflight blocks', async () => {
    const path = await wasmFolder({
      'pdf-tools/notes.md': 'token: ghp_0123456789abcdefABCDEF0123456789abcd'
    })
    const registry = registryFetch()
    const service = createNetworkArtifactService({
      cloud: fakeCloud([]),
      resolveAuth: async () => AUTH,
      fetchImpl: registry.fetchImpl
    })
    await expect(service.publish({ target: { kind: 'path', path } })).rejects.toBeInstanceOf(
      ArtifactPreflightBlockedError
    )
    expect(registry.calls).toEqual([])
  })

  it('creates a private listing, uploads each blob once and publishes the version', async () => {
    const path = await wasmFolder()
    const registry = registryFetch()
    const published: { visibility_tier: string; title: string; resource_kind: string }[] = []
    const service = createNetworkArtifactService({
      cloud: fakeCloud(published),
      resolveAuth: async () => AUTH,
      fetchImpl: registry.fetchImpl
    })
    const outcome = await service.publish({ target: { kind: 'path', path } })
    expect(outcome.status).toBe('published')
    expect(published[0]).toMatchObject({
      visibility_tier: 'private',
      title: 'pdf-tools',
      resource_kind: 'document_collection'
    })
    expect(registry.calls).toEqual([
      'POST /v1/cloud/network/resources/res-1/blobs/uploads',
      'PUT /v1/cloud/network/resources/res-1/blobs/uploads/up-1',
      'POST /v1/cloud/network/resources/res-1/blobs/uploads/up-1/commit',
      'POST /v1/cloud/network/resources/res-1/versions'
    ])
    const wasm = buildWasmModule({ exports: ['convert'] })
    expect(registry.bodies[0]).toEqual({
      sha256: createHash('sha256').update(wasm).digest('hex'),
      media_type: 'application/wasm',
      byte_length: wasm.byteLength
    })
    expect(registry.bodies.at(-1)).toMatchObject({
      blobs: [{ blob_id: '0193b6a4-7c2e-7000-8000-000000000001' }]
    })
  })

  it('publishes a new version onto an existing resource', async () => {
    const path = await wasmFolder()
    const registry = registryFetch()
    const published: unknown[] = []
    const service = createNetworkArtifactService({
      cloud: fakeCloud(published),
      resolveAuth: async () => AUTH,
      fetchImpl: registry.fetchImpl
    })
    const outcome = await service.publish({
      target: { kind: 'path', path },
      resourceId: 'res-9',
      options: { versionLabel: '0.2.0' }
    })
    expect(published).toEqual([])
    expect(outcome.status === 'published' && outcome.resourceId).toBe('res-9')
    expect(outcome.envelope.version_label).toBe('0.2.0')
  })

  it('reports a server without the registry instead of failing the publish', async () => {
    const path = await wasmFolder()
    const service = createNetworkArtifactService({
      cloud: fakeCloud([]),
      resolveAuth: async () => AUTH,
      fetchImpl: registryFetch({ versionsMissing: true }).fetchImpl
    })
    const outcome = await service.publish({ target: { kind: 'path', path } })
    expect(outcome.status).toBe('registry_unavailable')
    expect(outcome.status === 'registry_unavailable' && outcome.message).toContain(
      'does not host artifact versions yet'
    )
  })

  it('calls a remote binding a service and keeps the owner title', async () => {
    const path = await wasmFolder()
    const service = createNetworkArtifactService({
      cloud: fakeCloud([]),
      resolveAuth: async () => AUTH
    })
    const preview = await service.preview({ kind: 'path', path }, { title: 'PDF tools' })
    const payload = artifactResourcePayload(
      {
        ...preview.envelope,
        bindings: [{ transport: 'rest', endpoint: 'https://api.example.com', operations: [] }]
      },
      { target: { kind: 'path', path } }
    )
    expect(payload.resource_kind).toBe('service')
    expect(payload.title).toBe('PDF tools')
    expect(payload.resource_slug).toBe('pdf-tools')
  })
})
