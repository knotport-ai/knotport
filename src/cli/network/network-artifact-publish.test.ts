import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import type { HandlerContext } from '../dispatch/dispatch'
import { COMMAND_SPECS } from '../specs'
import { NETWORK_HANDLERS } from './network'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))
const DIGEST = 'a'.repeat(64)

function flagsOf(argv: string[]): Map<string, string | boolean> {
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(argv, COMMAND_PATHS, COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  return parsed.flags
}

const DRY_RUN = {
  status: 'dry_run',
  envelope: {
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
        byte_length: 40
      }
    ],
    capabilities: [{ id: 'wasm.exports', operations: [{ id: 'convert' }] }]
  },
  digest: DIGEST,
  risk: { tier: 'R2' },
  analysis: { omitted: [] },
  preflight: { ok: true, findings: [], scannedFiles: 0 }
}

async function run(command: string, argv: string[], result: unknown, json = false) {
  const call = vi.fn().mockResolvedValue({ ok: true, result })
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  await NETWORK_HANDLERS[command]!({
    flags: flagsOf(argv),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers only call client.call.
    client: { call } as unknown as HandlerContext['client'],
    cwd: '/work',
    json
  })
  return { call, output: log.mock.calls.map((args) => String(args[0])).join('\n') }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('knotport network publish as an artifact', () => {
  it('dry-runs a folder with no title and prints the machine facts', async () => {
    const { call, output } = await run(
      'network publish',
      ['network', 'publish', './pdf-tools', '--dry-run'],
      DRY_RUN
    )
    expect(call).toHaveBeenCalledWith('network.artifacts.publish', {
      path: '/work/pdf-tools',
      dryRun: true
    })
    expect(output).toContain('Dry run: nothing was sent.')
    expect(output).toContain('pdf-tools@0.1.0  wasm  R2')
    expect(output).toContain('Operations  convert')
  })

  it('publishes a new version from a manifest file and a URL', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cli-manifest-'))
    try {
      const manifestPath = join(dir, 'artifact.json')
      await writeFile(
        manifestPath,
        JSON.stringify({ artifact_id: 'travel', version_label: '2.0.0' })
      )
      const { call } = await run(
        'network publish',
        [
          'network',
          'publish',
          'https://api.example.com/openapi.json',
          '--manifest',
          manifestPath,
          '--new-version',
          'res_tools_01',
          '--version-label',
          '2.0.0',
          '--json'
        ],
        { ...DRY_RUN, status: 'published', resourceId: 'res_tools_01', created: true },
        true
      )
      expect(call).toHaveBeenCalledWith('network.artifacts.publish', {
        url: 'https://api.example.com/openapi.json',
        manifest: { artifact_id: 'travel', version_label: '2.0.0' },
        resourceId: 'res_tools_01',
        versionLabel: '2.0.0'
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('leaves the hosted-listing publish alone when no artifact flag is given', async () => {
    const { call } = await run(
      'network publish',
      ['network', 'publish', './index.html', '--category', 'content', '--type', 'page'],
      { resource: { resource_id: 'res_1', title: 'Index', resource_slug: 'index' }, binding: null },
      true
    )
    expect(call.mock.calls[0]?.[0]).toBe('ucp.resources.publish')
  })

  it('lists versions and passes the machine search filters', async () => {
    const list = await run('network versions', ['network', 'versions', 'res_tools_01'], {
      versions: [
        {
          id: 'v1',
          version_label: '0.1.0',
          manifest_digest: DIGEST,
          risk_tier: 'R2',
          publication_state: 'published',
          created_at: '2026-12-01T00:00:00Z'
        }
      ]
    })
    expect(list.call).toHaveBeenCalledWith('network.versions.list', { resourceId: 'res_tools_01' })
    expect(list.output).toContain('0.1.0  sha256:aaaaaaaaaaaa  R2  published')

    const search = await run(
      'network search',
      ['network', 'search', '--artifact-kind', 'WASM', '--transport', 'mcp', '--max-risk', 'r2'],
      []
    )
    expect(search.call).toHaveBeenCalledWith('ucp.resources.discover', {
      artifactKind: 'wasm',
      transport: 'mcp',
      maxRiskTier: 'R2'
    })
  })

  it('refuses an unknown risk tier', async () => {
    await expect(
      run('network search', ['network', 'search', '--max-risk', 'R9'], [])
    ).rejects.toThrow(/expected R0, R1, R2, R3/)
  })
})
