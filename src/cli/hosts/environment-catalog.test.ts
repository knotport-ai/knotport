// @knotport-isolated-worker: the pairing store's placement is sealed once per process.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { main } from '../index'
import { encodePairingOffer } from '../../shared/remote-runtime/pairing/pairing'
import {
  closeAdmittedEnvironmentStore,
  useInlineEnvironmentStoreForCli
} from '../../shared/remote-runtime/host-store/runtime-environment-store-execution'
import {
  addEnvironmentFromPairingCode,
  listEnvironments
} from '../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  readPersistedEnvironmentStore,
  writeEnvironmentStore
} from '../../shared/remote-runtime/host-store/runtime-environment-store-file'
import type { DefaultHostReading } from './environment-default-host'
import type { EnvironmentReachability } from './environment-status-probe'

const { defaultHost, reachability } = vi.hoisted(() => {
  const holder: { reading: DefaultHostReading } = { reading: { known: false } }
  return { defaultHost: holder, reachability: new Map<string, EnvironmentReachability>() }
})
// This machine's running app and the network are stood in for; the pairing store is real.
vi.mock('./environment-default-host', () => ({
  readDefaultHost: async () => defaultHost.reading
}))
vi.mock('./environment-status-probe', () => ({
  probeEnvironments: async (_userDataPath: string, ids: readonly string[]) =>
    new Map(ids.map((id) => [id, reachability.get(id) ?? { status: 'offline', reason: 'x' }]))
}))

let profile: string
let output: ReturnType<typeof vi.spyOn>
let errors: ReturnType<typeof vi.spyOn>
let priorExitCode: typeof process.exitCode

const pairingCode = (seed: number, endpoint: string): string =>
  encodePairingOffer({
    v: 2,
    endpoint,
    deviceToken: `device-token-${seed}`,
    publicKeyB64: Buffer.alloc(32, seed).toString('base64'),
    scope: 'runtime'
  })
const add = (name: string, seed: number, endpoint = `ws://192.168.1.${seed}:6768`) =>
  addEnvironmentFromPairingCode(profile, { name, pairingCode: pairingCode(seed, endpoint) })
type ListedEnvironment = { id: string; reachability?: EnvironmentReachability }
type PrintedJson = {
  ok: boolean
  result: {
    environments: ListedEnvironment[]
    serverAccess?: { deviceId: string; revokeCommand: string }
  }
  error: { code: string; message: string; data: { matches: { id: string }[] } }
}
const lastJson = (): PrintedJson => JSON.parse(String(output.mock.lastCall![0]))
const printed = (): string => output.mock.calls.map(([line]) => String(line)).join('\n')
const savedIds = async (): Promise<string[]> =>
  (await listEnvironments(profile)).map((environment) => environment.id)

// The store runs inline for the whole file: its placement is decided once per process.
beforeAll(useInlineEnvironmentStoreForCli)
afterAll(closeAdmittedEnvironmentStore)
beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'knotport-environment-catalog-'))
  priorExitCode = process.exitCode
  process.exitCode = undefined
  output = vi.spyOn(console, 'log').mockImplementation(() => {})
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('KNOTPORT_USER_DATA_PATH', profile)
  vi.stubEnv('KNOTPORT_PAIRING_CODE', '')
  vi.stubEnv('KNOTPORT_ENVIRONMENT', '')
  vi.stubEnv('KNOTPORT_SESSION_TOOL_TOKEN', undefined)
  vi.stubEnv('KNOTPORT_TERMINAL_HANDLE', undefined)
  defaultHost.reading = { known: true, environmentId: null }
  reachability.clear()
})
afterEach(async () => {
  process.exitCode = priorExitCode
  vi.unstubAllEnvs()
  output.mockRestore()
  errors.mockRestore()
  rmSync(profile, { recursive: true, force: true })
})

describe('knotport environment list', () => {
  it('prints a table with id, name, default marker, transport and last use', async () => {
    const studio = await add('mac-studio', 11)
    const mini = await add('mac-mini', 12, 'ws://100.64.1.20:6768')
    defaultHost.reading = { known: true, environmentId: mini.id }

    await main(['environment', 'list'])

    expect(process.exitCode).toBeUndefined()
    const [header, ...rows] = printed().split('\n')
    expect(header).toMatch(/^ID\s+NAME\s+DEFAULT\s+TRANSPORT\s+LAST USED$/)
    expect(rows).toEqual([
      expect.stringMatching(new RegExp(`^${mini.id}\\s+mac-mini\\s+yes\\s+tailscale\\s+never$`)),
      expect.stringMatching(new RegExp(`^${studio.id}\\s+mac-studio\\s+-\\s+lan\\s+never$`))
    ])
  })

  it('reports the same facts as JSON without any credential', async () => {
    const studio = await add('mac-studio', 11)
    defaultHost.reading = { known: true, environmentId: studio.id }

    await main(['environment', 'list', '--json'])

    const { ok, result } = lastJson()
    expect(ok).toBe(true)
    expect(result).toMatchObject({
      defaultHostKnown: true,
      defaultEnvironmentId: studio.id,
      environments: [{ id: studio.id, name: 'mac-studio', transport: 'lan', isDefault: true }]
    })
    expect(result.environments[0]).not.toHaveProperty('reachability')
    expect(printed()).not.toContain('device-token-11')
  })

  it('adds online and offline status only when asked to check', async () => {
    const studio = await add('mac-studio', 11)
    const mini = await add('mac-mini', 12)
    reachability.set(studio.id, { status: 'online', machineName: 'Studio' })
    reachability.set(mini.id, { status: 'offline', reason: 'runtime_unavailable' })

    await main(['environment', 'list', '--check'])
    expect(printed().split('\n')[0]).toMatch(/TRANSPORT\s+STATUS\s+LAST USED$/)
    expect(printed()).toMatch(/mac-studio\s+-\s+lan\s+online\s+never/)
    expect(printed()).toMatch(/mac-mini\s+-\s+lan\s+offline \(runtime_unavailable\)\s+never/)

    await main(['environment', 'list', '--check', '--json'])
    expect(lastJson().result.environments.map((entry) => entry.reachability)).toEqual([
      { status: 'offline', reason: 'runtime_unavailable' },
      { status: 'online', machineName: 'Studio' }
    ])
  })

  it('marks the default as unknown while Knotport is not running', async () => {
    await add('mac-studio', 11)
    defaultHost.reading = { known: false }

    await main(['environment', 'list'])
    expect(printed()).toMatch(/mac-studio\s+\?\s+lan/)
    expect(printed()).toContain('Knotport is not running here')

    await main(['environment', 'list', '--json'])
    expect(lastJson().result).toMatchObject({ defaultHostKnown: false })
    expect(lastJson().result.environments[0]).not.toHaveProperty('isDefault')
  })

  it('says so when nothing is paired', async () => {
    await main(['environment', 'list'])
    expect(printed()).toBe('No saved environments.')
  })
})

describe('knotport environment rm', () => {
  it('removes nothing without --yes and prints the confirming command', async () => {
    const studio = await add('mac-studio', 11)

    await main(['environment', 'rm', '--environment', 'mac-studio', '--json'])

    expect(process.exitCode).toBe(1)
    expect(lastJson()).toMatchObject({
      ok: false,
      error: {
        code: 'confirmation_required',
        message: expect.stringContaining(`mac-studio (${studio.id})`),
        data: {
          nextSteps: [expect.stringContaining(`environment rm --environment ${studio.id} --yes`)]
        }
      }
    })
    expect(await savedIds()).toEqual([studio.id])
  })

  it('removes an offline server by name: its credential goes and the other server stays', async () => {
    const studio = await add('mac-studio', 11)
    const mini = await add('mac-mini', 12)
    // An unreachable server is removed all the same: removal never dials it.
    reachability.set(studio.id, { status: 'offline', reason: 'runtime_unavailable' })

    await main(['environment', 'rm', '--environment', 'mac-studio', '--yes', '--json'])

    expect(process.exitCode).toBeUndefined()
    expect(lastJson()).toMatchObject({
      ok: true,
      result: { removed: { id: studio.id, name: 'mac-studio' }, wasDefaultHost: false }
    })
    expect(printed()).not.toContain('device-token-11')
    expect(await savedIds()).toEqual([mini.id])
    // Nothing of the removed pairing is left on disk: its token and host key are gone with it.
    const onDisk = JSON.stringify(readPersistedEnvironmentStore(profile))
    expect(onDisk).not.toContain('device-token-11')
    expect(onDisk).toContain('device-token-12')
  })

  it('reports what the running app does next in plain text', async () => {
    const studio = await add('mac-studio', 11)

    await main(['environment', 'rm', '--environment', studio.id, '--yes'])

    expect(printed()).toBe(
      [
        `Removed environment mac-studio (${studio.id}).`,
        'Knotport is closing its connection and clearing its cached state.'
      ].join('\n')
    )
  })

  it('says the cleanup waits for the next start when Knotport is not running', async () => {
    const studio = await add('mac-studio', 11)
    defaultHost.reading = { known: false }

    await main(['environment', 'rm', '--environment', studio.id, '--yes'])

    expect(printed()).toContain('Knotport is not running here')
    expect(await savedIds()).toEqual([])
  })

  it('names the command that revokes this computer on the removed server', async () => {
    const studio = await add('mac-studio', 11)
    const store = readPersistedEnvironmentStore(profile)
    writeEnvironmentStore(profile, {
      version: 1,
      environments: store.environments.map((entry) => ({ ...entry, pairedDeviceId: 'device-7' }))
    })

    await main(['environment', 'rm', '--environment', studio.id, '--yes', '--json'])

    expect(lastJson().result.serverAccess).toEqual({
      deviceId: 'device-7',
      revokeCommand: 'knotport pair revoke device-7 --yes'
    })
  })

  it('refuses the default host until --force, then hands the default back to this computer', async () => {
    const studio = await add('mac-studio', 11)
    const mini = await add('mac-mini', 12)
    defaultHost.reading = { known: true, environmentId: studio.id }

    await main(['environment', 'rm', '--environment', 'mac-studio', '--yes', '--json'])
    expect(process.exitCode).toBe(1)
    expect(lastJson()).toMatchObject({
      ok: false,
      error: {
        code: 'default_host',
        data: { nextSteps: expect.arrayContaining([expect.stringContaining('--force --yes')]) }
      }
    })
    expect(await savedIds()).toEqual([mini.id, studio.id])

    process.exitCode = undefined
    await main(['environment', 'rm', '--environment', 'mac-studio', '--yes', '--force'])
    expect(process.exitCode).toBeUndefined()
    expect(printed()).toContain(
      'It was the default host for new projects; the default is now this computer.'
    )
    expect(await savedIds()).toEqual([mini.id])
  })

  it('refuses a name two servers share and lists both ids', async () => {
    const first = await add('office-mac', 11)
    const second = await add('other', 12)
    const store = readPersistedEnvironmentStore(profile)
    // Two Macs with one name: saved by an older build, or renamed by hand.
    writeEnvironmentStore(profile, {
      version: 1,
      environments: store.environments.map((entry) => ({ ...entry, name: 'office-mac' }))
    })

    await main(['environment', 'rm', '--environment', 'office-mac', '--yes', '--json'])

    expect(process.exitCode).toBe(1)
    const { error } = lastJson()
    expect(error.code).toBe('ambiguous_environment')
    expect(error.message).toContain(first.id)
    expect(error.message).toContain(second.id)
    expect(error.data.matches.map((match) => match.id).sort()).toEqual([first.id, second.id].sort())
    expect(JSON.stringify(error)).not.toContain('device-token')
    expect((await savedIds()).sort()).toEqual([first.id, second.id].sort())

    // The exact id still removes exactly one of them.
    process.exitCode = undefined
    await main(['environment', 'rm', '--environment', second.id, '--yes', '--json'])
    expect(process.exitCode).toBeUndefined()
    expect(await savedIds()).toEqual([first.id])
  })

  it('fails cleanly for an id or name nothing has', async () => {
    const studio = await add('mac-studio', 11)

    await main(['environment', 'rm', '--environment', 'no-such-server', '--yes', '--json'])
    expect(process.exitCode).toBe(1)
    expect(lastJson()).toMatchObject({
      ok: false,
      error: {
        code: 'environment_not_found',
        message: 'No saved environment has the id or name "no-such-server".'
      }
    })

    process.exitCode = undefined
    await main(['environment', 'rm', '--environment', 'no-such-server', '--yes'])
    expect(process.exitCode).toBe(1)
    expect(errors.mock.calls.flat().join('\n')).toContain('No saved environment has the id or name')
    expect(await savedIds()).toEqual([studio.id])
  })
})
