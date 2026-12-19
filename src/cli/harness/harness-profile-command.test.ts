import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { HARNESS_PROFILE_FEED_ENV } from './harness-profile-catalog-cache'
import {
  HARNESS_PROFILE_HANDLERS,
  type HarnessProfileCommandResult
} from './harness-profile-command'

const run = HARNESS_PROFILE_HANDLERS['harness profile']
const LISTED_AT = Date.UTC(2026, 11, 18, 9, 0, 0)
const success = (result: unknown) => ({
  ok: true as const,
  id: 'call',
  result,
  _meta: { runtimeId: 'runtime-1' }
})

let dir: string
let client: RuntimeClient
let printed: string[]

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'harness-profile-command-'))
  client = new RuntimeClient(dir, 1000, null, null)
  vi.stubEnv(HARNESS_PROFILE_FEED_ENV, 'off')
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line)
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(dir, { recursive: true, force: true })
})

function output(): HarnessProfileCommandResult {
  return JSON.parse(printed.join('\n')).result
}

describe('knotport harness profile', () => {
  it('reports an explicit profile without reading a provider listing', async () => {
    const call = vi.spyOn(client, 'call')
    await run({
      flags: new Map([
        ['harness-profile', 'guided'],
        ['model', 'alpha-1']
      ]),
      client,
      cwd: dir,
      json: true
    })
    expect(call).not.toHaveBeenCalled()
    expect(output()).toMatchObject({
      profile: 'guided',
      reason: 'explicit-flag',
      catalogSource: 'flag',
      applied: false,
      sources: {
        catalog: { origin: 'bundled', refresh: 'disabled' },
        liveCatalog: { status: 'skipped' }
      }
    })
  })

  it('classifies the default model of the live listing for the default agent', async () => {
    vi.spyOn(client, 'call').mockImplementation(async (method: string) => {
      if (method === 'preflight.installedAgents') {
        return success({ agents: ['claude'], settings: { defaultTuiAgent: 'claude' } })
      }
      if (method === 'agentSession.modelCatalog') {
        return success({
          origin: 'probe',
          verified: true,
          fetchedAt: LISTED_AT,
          models: [
            {
              id: 'alpha-1',
              label: 'Alpha',
              isDefault: true,
              efforts: [
                { value: 'low', label: 'Low' },
                { value: 'max', label: 'Max' }
              ]
            }
          ]
        })
      }
      if (method === 'status.get') {
        return success({ runtimeId: 'runtime-1', capabilities: [] })
      }
      throw new RuntimeClientError('method_not_found', method)
    })
    vi.spyOn(client, 'isRemote', 'get').mockReturnValue(true)
    await run({ flags: new Map(), client, cwd: dir, json: true })
    expect(output()).toMatchObject({
      profile: 'frontier-native',
      reason: 'live-catalog-capability',
      agent: 'claude',
      model: 'alpha-1',
      catalogSource: 'live-provider-catalog',
      catalogUpdatedAt: new Date(LISTED_AT).toISOString(),
      sources: { liveCatalog: { status: 'listed', agent: 'claude' } }
    })
  })

  it('falls back to guided when Knotport cannot be reached', async () => {
    vi.spyOn(client, 'call').mockRejectedValue(
      new RuntimeClientError('runtime_unavailable', 'Knotport is not running.')
    )
    vi.spyOn(client, 'isRemote', 'get').mockReturnValue(true)
    await run({
      flags: new Map([
        ['agent', 'codex'],
        ['model', 'beta-2']
      ]),
      client,
      cwd: dir,
      json: true
    })
    expect(output()).toMatchObject({
      profile: 'guided',
      reason: 'fallback-guided',
      agent: 'codex',
      model: 'beta-2',
      sources: { liveCatalog: { status: 'unavailable', why: 'Knotport is not running.' } }
    })
  })

  it('rejects an unknown profile', async () => {
    await expect(
      run({ flags: new Map([['harness-profile', 'turbo']]), client, cwd: dir, json: true })
    ).rejects.toThrow(/--harness-profile must be one of/)
  })
})
