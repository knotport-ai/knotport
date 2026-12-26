import { describe, expect, beforeEach, it, vi } from 'vitest'
import { ArtifactSharingDisabledError } from '../../../../../shared/artifacts/artifact-sharing-gate'
import type { RpcContext } from '../../core'

const state = vi.hoisted(() => ({ teamBlocked: false }))
const artifacts = vi.hoisted(() => ({
  preview: vi.fn(),
  publish: vi.fn(),
  listVersions: vi.fn(),
  getVersion: vi.fn(),
  deprecateVersion: vi.fn()
}))
const service = vi.hoisted(() => ({ getResource: vi.fn(), network: () => ({ artifacts }) }))

vi.mock('../../../../knotport-profiles/cloud-auth/active-team-capabilities', () => ({
  isTeamFeatureBlocked: () => state.teamBlocked
}))
vi.mock('../../../../ucp/ucp-service-slot', () => ({ resolveUcpService: async () => service }))

import { ArtifactPreflightBlockedError } from '../../../../ucp/network-artifact-service'
import { NETWORK_ARTIFACT_METHODS } from './network-artifact-methods'

function call(name: string, params: unknown, extra: Record<string, unknown> = {}) {
  const method = NETWORK_ARTIFACT_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`missing ${name}`)
  }
  const parsed = method.params?.parse(params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only runtime.requireStore and caller from the context.
  const context = {
    runtime: { requireStore: () => ({ getSettings: () => ({}) }) },
    caller: { kind: 'desktop' },
    ...extra
  } as unknown as RpcContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: params were parsed by the method's own schema above.
  const handler = method.handler as unknown as (p: unknown, c: RpcContext) => Promise<unknown>
  return handler(parsed, context)
}

const BOT_SESSION = {
  caller: {
    kind: 'agent-session',
    principalKind: 'bot',
    botId: 'bot-1',
    sessionId: 'sess-1',
    actsFor: 'owner',
    tainted: false
  }
}

beforeEach(() => {
  state.teamBlocked = false
  vi.clearAllMocks()
  artifacts.preview.mockResolvedValue({ digest: 'd' })
  artifacts.publish.mockResolvedValue({ status: 'dry_run' })
})

describe('network artifact methods', () => {
  it('previews a path, pasted text or a lone manifest with no prose', async () => {
    await call('network.envelope.extract', { path: './tool' })
    await call('network.envelope.extract', { text: '{"openapi":"3.1.0"}', name: 'api.json' })
    await call('network.envelope.extract', { manifest: { schema: 'com.knotport.artifact/1' } })
    expect(artifacts.preview.mock.calls.map((args) => args[0])).toEqual([
      { kind: 'path', path: './tool' },
      { kind: 'inline', text: '{"openapi":"3.1.0"}', name: 'api.json' },
      { kind: 'inline', text: '{"schema":"com.knotport.artifact/1"}' }
    ])
    expect(() => call('network.envelope.extract', {})).toThrow()
    expect(() => call('network.envelope.extract', { path: 'a', text: 'b' })).toThrow()
  })

  it('keeps an agent from making an artifact public without the device switch', async () => {
    await expect(
      call(
        'network.artifacts.publish',
        { path: './tool', visibility: 'public_discoverable' },
        BOT_SESSION
      )
    ).rejects.toBeInstanceOf(ArtifactSharingDisabledError)
    expect(artifacts.publish).not.toHaveBeenCalled()
  })

  it('lets anyone dry-run, since nothing leaves the machine', async () => {
    state.teamBlocked = true
    await call(
      'network.artifacts.publish',
      { path: './tool', visibility: 'public_discoverable', dryRun: true },
      BOT_SESSION
    )
    expect(artifacts.publish).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }))
  })

  it('judges a new version by its resource visibility while the team blocks sharing', async () => {
    state.teamBlocked = true
    service.getResource.mockResolvedValue({ visibility_tier: 'contacts' })
    await expect(
      call('network.artifacts.publish', { path: './tool', resourceId: 'res-1' })
    ).rejects.toThrow(/turned off by your team/)
    service.getResource.mockResolvedValue({ visibility_tier: 'private' })
    await call('network.artifacts.publish', { path: './tool', resourceId: 'res-1' })
    expect(artifacts.publish).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'res-1', target: { kind: 'path', path: './tool' } })
    )
  })

  it('turns a blocked preflight into an argument error that lists the findings', async () => {
    artifacts.publish.mockRejectedValue(
      new ArtifactPreflightBlockedError({
        ok: false,
        scannedFiles: 1,
        scannedBytes: 10,
        findings: [
          {
            category: 'secret',
            rule: 'provider-key',
            file: 'run.py',
            line: 3,
            message: 'A provider API key.',
            severity: 'block'
          }
        ]
      })
    )
    await expect(call('network.artifacts.publish', { path: './tool' })).rejects.toThrow(
      /run\.py:3: A provider API key/
    )
  })

  it('reads and deprecates versions', async () => {
    await call('network.versions.list', { resourceId: 'res-1', limit: 5 })
    await call('network.versions.get', { resourceId: 'res-1', versionRef: '0.1.0' })
    await call('network.versions.deprecate', { resourceId: 'res-1', versionId: 'ver-1' })
    expect(artifacts.listVersions).toHaveBeenCalledWith('res-1', { limit: 5 })
    expect(artifacts.getVersion).toHaveBeenCalledWith('res-1', '0.1.0')
    expect(artifacts.deprecateVersion).toHaveBeenCalledWith('res-1', 'ver-1')
  })
})
