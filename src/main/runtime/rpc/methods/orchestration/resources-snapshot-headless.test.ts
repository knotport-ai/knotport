// A headless server: no Electron window, no native sampler socket. The local CLI reads the
// snapshot through the real dispatcher and gets the numbers the Tasks page schedule frame uses.
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { parseArgs, validateCommandAndFlags } from '../../../../../cli/arguments/args'
import type { HandlerContext } from '../../../../../cli/dispatch/dispatch'
import { RESOURCES_HANDLERS } from '../../../../../cli/resources/resources'
import { RESOURCES_COMMAND_SPECS as specs } from '../../../../../cli/specs/resources'
import { ResourcesSnapshot } from '../../../../../shared/orchestration/resources-snapshot'
import { cliJsonSnapshot } from '../../../../../shared/orchestration/resources-snapshot.fixture'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { RuntimeStore } from '../../../construction/runtime-store-contract'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { readPoolResources } from '../../../orchestration/scheduler/pool-resources'
import { providerReadiness } from '../../../orchestration/scheduler/resources-snapshot'
import { providerLimitLedger } from '../../../../providers/failover/provider-limit-ledger'
import { RpcDispatcher } from '../../dispatcher'
import type { RpcDispatchStreamingOptions } from '../../dispatch/dispatcher-stream-options'
import type { RpcContext } from '../../core'
import { RESOURCE_TELEMETRY_METHODS } from './resource-telemetry-methods'

const socket = vi.hoisted(() => ({ opened: 0 }))
vi.mock('../../../../native-backend/resource-telemetry-socket', () => ({
  openResourceSocket: async () => {
    socket.opened++
    return null
  },
  resourceReadings: async function* () {}
}))
vi.mock('../../../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => tmpdir()
}))

const dbs: OrchestrationDb[] = []
afterEach(() => {
  for (const db of dbs.splice(0)) {
    db.close()
  }
  vi.restoreAllMocks()
})

function headlessServer() {
  const db = new OrchestrationDb(':memory:')
  dbs.push(db)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the pool reads only settings.
  const store = { getSettings: () => ({ maxConcurrentWorkers: 3 }) } as unknown as RuntimeStore
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dispatcher and snapshot read only these members.
  const runtime = {
    getRuntimeId: () => 'headless-fixture',
    getOrchestrationDb: () => db,
    requireStore: () => store,
    getUsageRateLimits: () => null
  } as unknown as KnotportRuntimeService
  const dispatcher = new RpcDispatcher({ runtime, methods: RESOURCE_TELEMETRY_METHODS })
  let request = 0
  const rpc = (options: RpcDispatchStreamingOptions) =>
    dispatcher.dispatch(
      { id: `req-${++request}`, authToken: 'fixture', method: 'orchestration.resourcesSnapshot' },
      options
    )
  return { runtime, rpc }
}

const localCli: RpcDispatchStreamingOptions = {
  caller: { kind: 'local-cli' },
  callerScope: { kind: 'owner' }
}

it('answers the local CLI with a fallback snapshot whose slots match the schedule frame', async () => {
  const { runtime, rpc } = headlessServer()
  const response = await rpc(localCli)
  if (!response.ok) {
    throw new Error(response.error.message)
  }
  const snapshot = ResourcesSnapshot.parse(response.result)
  expect(socket.opened).toBeGreaterThan(0)
  expect(snapshot.host.source).toBe('fallback')
  expect(snapshot.host.ramTotalMiB).toBeGreaterThan(0)
  expect(snapshot.power.policyMode).toBe('unknown')
  // The process-wide failover ledger, as the Tasks page and failover read it.
  expect(snapshot.providers).toEqual(providerReadiness(null, providerLimitLedger))

  const frame = await readPoolResources(runtime, [])
  expect(snapshot.slots).toEqual({
    targetSlots: frame.capacity,
    maxActiveWorkers: frame.governor?.configuredMax,
    activeWorkers: 0,
    available: frame.capacity,
    queueDepth: 0,
    perAgentCap: frame.accountCap,
    agents: [],
    governor: frame.governor
  })
  expect(snapshot.slots?.governor.policyMode).toBe('static')
  expect(snapshot.slots?.targetSlots).toBe(3)
})

it('refuses paired devices, paired windows and unidentified callers', async () => {
  const { rpc } = headlessServer()
  for (const options of [
    { caller: { kind: 'paired-device', deviceId: 'phone' } },
    { caller: { kind: 'paired-device', deviceId: 'laptop', agent: true } },
    { pairedDeviceId: 'phone', clientKind: 'mobile' },
    { caller: { kind: 'local-cli' }, callerScope: { kind: 'runtime-paired', grants: [] } },
    // A declared client the transport could not identify.
    { clientKind: 'runtime' }
  ] satisfies RpcDispatchStreamingOptions[]) {
    const response = await rpc(options)
    expect(response.ok).toBe(false)
    if (!response.ok) {
      expect(response.error.message).toContain('only on this computer')
    }
  }
  const desktop = await rpc({ caller: { kind: 'desktop' } })
  expect(desktop.ok).toBe(true)

  // A paired Knotport coordinating a Run here is refused before the handler reads anything.
  const method = RESOURCE_TELEMETRY_METHODS.find(
    (entry) => entry.name === 'orchestration.resourcesSnapshot'
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the peer check reads only the caller and its Run label.
  const peer = {
    caller: { kind: 'local-cli' },
    orchestrationCaller: { kind: 'peer', peerRun: { run_id: 'run_peer', home_label: 'Studio' } },
    runtime: { getOrchestrationDb: () => null }
  } as unknown as RpcContext
  if (method?.name !== 'orchestration.resourcesSnapshot') {
    throw new Error('Missing orchestration.resourcesSnapshot')
  }
  await expect(async () => method.handler(undefined, peer)).rejects.toThrow(
    'only this server can run it'
  )
})

it('prints the same snapshot from knotport resources --json and --watch over the dispatcher', async () => {
  const { rpc } = headlessServer()
  const call = async (method: string) => {
    expect(method).toBe('orchestration.resourcesSnapshot')
    const response = await rpc(localCli)
    if (!response.ok) {
      throw new Error(response.error.message)
    }
    return response
  }
  const run = async (rawArgs: string[]) => {
    const args = parseArgs(
      rawArgs,
      specs.map((spec) => spec.path),
      specs
    )
    validateCommandAndFlags(specs, args)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: in-process transport with parsed arguments.
    const ctx = {
      rawArgs,
      flags: args.flags,
      cwd: process.cwd(),
      json: args.flags.get('json') === true,
      client: { call }
    } as unknown as HandlerContext
    await RESOURCES_HANDLERS.resources(ctx)
  }

  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  await run(['resources', '--json'])
  expect(cliJsonSnapshot(String(log.mock.calls[0][0])).host.source).toBe('fallback')

  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  await run(['resources', '--watch', '--json', '--interval', '500', '--count', '2'])
  expect(write).toHaveBeenCalledTimes(2)
  for (const [line] of write.mock.calls) {
    expect(cliJsonSnapshot(String(line)).slots?.targetSlots).toBe(3)
  }

  log.mockClear()
  await run(['resources'])
  expect(String(log.mock.calls[0][0])).toContain('Host      fallback sampler')
  expect(String(log.mock.calls[0][0])).toContain('Slots     0 of 3 in use · 3 available')
})
