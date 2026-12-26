import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  canonicalJson,
  machineArtifactEnvelope
} from '../../shared/network/artifact-canonical-json'
import { RemoteArtifactEnvelopeWire } from '../../shared/network/artifact-envelope'
import type { SyncAuth } from '../people/people-sync-client'
import { ArtifactBlobMismatchError } from './network-artifact-client'
import { GrantAccessStoppedError } from './network-grant-runtime'
import { grantFixture } from './network-grant.test-support'
import { createNetworkGrantService } from './network-grant-service'
import { ResourceSandboxError, type UcpAuditRecord } from './resource-data-sandbox-proxy'

const AUTH: SyncAuth = { baseUrl: 'https://cloud.example.test', accessToken: 'session-token' }
const GRANT_ID = '6d1f0c2a-8b3e-4f7a-9c5d-2e4b6a8c0f13'
const BEARER = 'grant-bearer-0123456789'
const BYTES = new TextEncoder().encode('(module)')
const BLOB_SHA = createHash('sha256').update(BYTES).digest('hex')
const ENVELOPE = RemoteArtifactEnvelopeWire.parse({
  schema: 'com.knotport.artifact/1',
  artifact_id: 'pdf-tools',
  version_label: '1.0.0',
  artifact_kinds: ['wasm'],
  blobs: [
    {
      role: 'module',
      logical_path: 'lib/pdf-tools.wasm',
      sha256: BLOB_SHA,
      media_type: 'application/wasm',
      byte_length: BYTES.byteLength
    }
  ]
})
const MANIFEST = createHash('sha256')
  .update(canonicalJson(machineArtifactEnvelope(ENVELOPE)))
  .digest('hex')

type Route = (url: URL, init: RequestInit) => Response | undefined

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

let dir: string
let calls: { path: string; init: RequestInit }[]
let grant: Record<string, unknown>
let blobBytes: Uint8Array<ArrayBuffer>
let invokeAnswer: () => Response
const audit: UcpAuditRecord[] = []

const routes: Route[] = [
  (url, init) =>
    url.pathname.endsWith('/token') && init.method === 'POST'
      ? json(200, {
          access_token: BEARER,
          token_type: 'Bearer',
          expires_at: '2099-01-01T00:00:00Z',
          expires_in: 900,
          grant_id: GRANT_ID
        })
      : undefined,
  (url) => (url.pathname.endsWith('/invoke') ? invokeAnswer() : undefined),
  (url) =>
    url.pathname.endsWith('/revoke') ? json(200, { ...grant, status: 'revoked' }) : undefined,
  (url) =>
    url.pathname.includes('/blobs/') ? new Response(blobBytes, { status: 200 }) : undefined,
  (url) =>
    url.pathname.includes('/versions/')
      ? json(200, {
          id: 'ver-1',
          resource_id: 'res-1',
          version_label: '1.0.0',
          manifest_digest: MANIFEST,
          risk_tier: 'R1',
          publication_state: 'published',
          created_at: '2026-12-01T00:00:00Z',
          envelope: ENVELOPE,
          risk_facts: {}
        })
      : undefined,
  (url) => (url.pathname.endsWith(`/grants/${GRANT_ID}`) ? json(200, grant) : undefined)
]

const fetchImpl: typeof globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  calls.push({ path: url.pathname, init })
  for (const route of routes) {
    const answer = route(url, init)
    if (answer) {
      return answer
    }
  }
  return json(404, { error: { code: 'NOT_FOUND' } })
}

function service() {
  return createNetworkGrantService({
    resolveAuth: async () => AUTH,
    grantsDir: () => dir,
    fetchImpl,
    onAudit: (record) => audit.push(record)
  })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'grant-test-'))
  calls = []
  audit.length = 0
  blobBytes = BYTES
  grant = grantFixture({ id: GRANT_ID, manifest_digest: MANIFEST })
  invokeAnswer = () =>
    json(200, {
      invocation_id: 'inv-1',
      grant_id: GRANT_ID,
      resource_id: 'res-1',
      manifest_digest: MANIFEST,
      operation_id: 'render',
      status: 'admitted',
      remaining_daily_quota: 99,
      binding: {
        audience: 'https://pdf.example.com/run',
        transport: 'https',
        lease: 'secret-lease',
        expires_at: '2099-01-01T00:00:00Z'
      }
    })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('connect', () => {
  it('installs verified files, binds the sandbox and stores no token', async () => {
    const grants = service()
    const result = await grants.connect(GRANT_ID, { kind: 'bot', botId: 'bot-1' })
    expect(result.runtimeBinding).toBe(true)
    expect(result.installation?.files).toEqual([
      { path: 'lib/pdf-tools.wasm', sha256: BLOB_SHA, byteLength: BYTES.byteLength }
    ])
    const installed = await readFile(join(dir, GRANT_ID, 'files', 'lib', 'pdf-tools.wasm'))
    expect(new Uint8Array(installed)).toEqual(BYTES)
    // The blob went out under the grant bearer, the reads under the session.
    const blob = calls.find((call) => call.path.includes('/blobs/'))
    expect(new Headers(blob?.init.headers).get('authorization')).toBe(`Bearer ${BEARER}`)
    const stored = await readFile(join(dir, 'connections.json'), 'utf8')
    expect(stored).not.toContain(BEARER)
    expect(JSON.parse(stored)[GRANT_ID].target).toEqual({ kind: 'bot', botId: 'bot-1' })
    expect(grants.liveBindings()).toEqual([GRANT_ID])
  })

  it('refuses a revoked, paused or expired grant before asking for a token', async () => {
    for (const stopped of [
      { status: 'revoked' },
      { status: 'paused' },
      { expires_at: '2000-01-01T00:00:00Z' }
    ]) {
      grant = grantFixture({ id: GRANT_ID, manifest_digest: MANIFEST, ...stopped })
      await expect(service().connect(GRANT_ID)).rejects.toBeInstanceOf(GrantAccessStoppedError)
    }
    expect(calls.some((call) => call.path.endsWith('/token'))).toBe(false)
  })

  it('writes nothing when a blob does not match its SHA-256', async () => {
    blobBytes = new TextEncoder().encode('(tampered)')
    await expect(service().connect(GRANT_ID)).rejects.toBeInstanceOf(ArtifactBlobMismatchError)
    expect(await readdir(dir)).toEqual([])
  })

  it('refuses a version whose envelope is not the one the grant pins', async () => {
    grant = grantFixture({ id: GRANT_ID, manifest_digest: 'b'.repeat(64) })
    await expect(service().connect(GRANT_ID)).rejects.toThrow(/does not match the digest/)
    expect(calls.some((call) => call.path.includes('/blobs/'))).toBe(false)
  })

  it('binds an invoke grant without installing files', async () => {
    grant = grantFixture({ id: GRANT_ID, manifest_digest: MANIFEST, access_mode: 'invoke' })
    const result = await service().connect(GRANT_ID)
    expect(result.installation).toBeNull()
    expect(calls.some((call) => call.path.includes('/versions/'))).toBe(false)
  })
})

describe('invoke under a grant', () => {
  it('sends the idempotency key, holds back the lease and checks egress', async () => {
    grant = grantFixture({
      id: GRANT_ID,
      manifest_digest: MANIFEST,
      typed_terms: { allowed_egress_domains: ['pdf.example.com'] }
    })
    const grants = service()
    await grants.connect(GRANT_ID)
    const result = await grants.invoke({
      grantId: GRANT_ID,
      operationId: 'render',
      input: { page: 1 },
      idempotencyKey: 'idem-42'
    })
    expect(result.binding).toEqual({
      audience: 'https://pdf.example.com/run',
      transport: 'https',
      expires_at: '2099-01-01T00:00:00Z'
    })
    expect(JSON.stringify(result)).not.toContain('secret-lease')
    const sent = calls.find((call) => call.path.endsWith('/invoke'))
    expect(new Headers(sent?.init.headers).get('idempotency-key')).toBe('idem-42')
    expect(audit.map((record) => record.operation)).toContain('grant_invoke')
  })

  it('refuses outside the terms before any request leaves', async () => {
    const grants = service()
    await grants.connect(GRANT_ID)
    const before = calls.length
    const refused = (operationId: string, input: unknown) =>
      grants.invoke({ grantId: GRANT_ID, operationId, input }).catch((error: unknown) => error)
    expect(await refused('delete', {})).toBeInstanceOf(ResourceSandboxError)
    expect(await refused('render', 'not an object')).toBeInstanceOf(ResourceSandboxError)
    expect(await refused('render', { blob: 'x'.repeat(70 * 1024) })).toBeInstanceOf(
      ResourceSandboxError
    )
    let deep: Record<string, unknown> = {}
    for (let i = 0; i < 40; i += 1) {
      deep = { deep }
    }
    expect(await refused('render', deep)).toBeInstanceOf(ResourceSandboxError)
    expect(calls.length).toBe(before)
  })

  it('refuses a binding to a host the terms do not allow', async () => {
    const grants = service()
    await grants.connect(GRANT_ID)
    await expect(
      grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    ).rejects.toBeInstanceOf(ResourceSandboxError)
  })

  it('returns a binding without a lease as nothing to dial, with no egress check', async () => {
    // With no egress in the terms, the server names the binding but issues no lease for it.
    invokeAnswer = () =>
      json(200, {
        invocation_id: 'inv-2',
        grant_id: GRANT_ID,
        resource_id: 'res-1',
        manifest_digest: MANIFEST,
        operation_id: 'render',
        status: 'admitted',
        remaining_daily_quota: 98,
        remaining_total_quota: null,
        binding: {
          audience: 'https://pdf.example.com/run',
          transport: 'https',
          lease: null,
          expires_at: null
        }
      })
    const grants = service()
    await grants.connect(GRANT_ID)
    const result = await grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    expect(result.binding).toEqual({
      audience: 'https://pdf.example.com/run',
      transport: 'https',
      expires_at: null
    })
    expect(result.remaining_total_quota).toBeNull()
  })

  it('tears the binding down at once on 403 and stays stopped', async () => {
    const grants = service()
    await grants.connect(GRANT_ID)
    invokeAnswer = () => json(403, { error: { code: 'GRANT_REVOKED', message: 'grant revoked' } })
    await expect(
      grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    ).rejects.toMatchObject({ code: 'grant_stopped' })
    expect(grants.liveBindings()).toEqual([])
    grant = { ...grant, status: 'revoked' }
    await expect(
      grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    ).rejects.toBeInstanceOf(GrantAccessStoppedError)
    expect(audit.some((record) => record.operation === 'grant_teardown')).toBe(true)
  })

  it('spends the quota on 429 and refuses the next call locally', async () => {
    const grants = service()
    await grants.connect(GRANT_ID)
    invokeAnswer = () => json(429, { error: { code: 'QUOTA_EXHAUSTED', message: 'daily quota' } })
    await expect(
      grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    ).rejects.toMatchObject({ code: 'grant_quota_exhausted' })
    const before = calls.length
    await expect(
      grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    ).rejects.toBeInstanceOf(ResourceSandboxError)
    expect(calls.length).toBe(before)
  })

  it('keeps a pull-only grant from being invoked', async () => {
    grant = grantFixture({ id: GRANT_ID, manifest_digest: MANIFEST, access_mode: 'pull' })
    const grants = service()
    const result = await grants.connect(GRANT_ID)
    expect(result.runtimeBinding).toBe(false)
    await expect(
      grants.invoke({ grantId: GRANT_ID, operationId: 'render', input: {} })
    ).rejects.toBeInstanceOf(ResourceSandboxError)
  })
})

describe('revoke', () => {
  it('reaches the server first, then removes the binding, the files and the record', async () => {
    const grants = service()
    await grants.connect(GRANT_ID)
    const revoked = await grants.revoke(GRANT_ID, 'project ended')
    expect(revoked.status).toBe('revoked')
    expect(JSON.parse(String(calls.at(-1)?.init.body))).toEqual({ reason: 'project ended' })
    expect(grants.liveBindings()).toEqual([])
    expect(await readdir(dir)).toEqual(['connections.json'])
    expect(await grants.connections()).toEqual([])
  })
})
