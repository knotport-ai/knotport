import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ComputerUsePermissionStatusResult } from '../../../../../shared/computer/computer-use-permissions-types'
import type { RpcContext } from '../../core'

const { spawn, readStatus } = vi.hoisted(() => ({ spawn: vi.fn(), readStatus: vi.fn() }))

vi.mock('node:child_process', () => ({ spawn }))
vi.mock('@knotport/process-host', () => ({ runProcess: vi.fn() }))
vi.mock('../../../../computer/sidecar-transport/sidecar-client', () => ({}))
vi.mock('../../../../computer/computer-team-policy', () => ({
  assertTeamAllowsComputerUse: vi.fn()
}))
vi.mock('../../../../computer/macos-native/macos-native-provider-paths', () => ({
  resolveMacOSComputerUseAppPath: () => '/test/Knotport Computer Use.app'
}))
vi.mock('../../../../computer/macos-permissions/macos-computer-use-permission-status-gate', () => ({
  computerUsePermissionStatusGate: { read: readStatus, peek: readStatus }
}))

const missingAccessibility: ComputerUsePermissionStatusResult = {
  platform: 'darwin',
  helperAppPath: '/test/Knotport Computer Use.app',
  helperUnavailableReason: null,
  permissions: [
    { id: 'accessibility', status: 'not-granted' },
    { id: 'screenshots', status: 'granted' }
  ]
}

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'darwin' })
  readStatus.mockReset().mockResolvedValue(missingAccessibility)
  spawn.mockReset().mockImplementation(() => {
    const helper = Object.assign(new EventEmitter(), { unref: vi.fn() })
    queueMicrotask(() => helper.emit('spawn'))
    return helper
  })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform)
  vi.useRealTimers()
})

async function callPermissions(params: unknown) {
  const { COMPUTER_METHODS } = await import('./computer')
  const method = COMPUTER_METHODS.find((entry) => entry.name === 'computer.permissions')!
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The permission handler does not read context.
  return method.handler(method.params.parse(params), {} as RpcContext)
}

it('keeps legacy permission checks read-only even with missing Accessibility', async () => {
  for (const params of [{}, { id: 'accessibility', skipGranted: true }, { openSetup: false }]) {
    const result = await callPermissions(params)
    expect(result).toMatchObject({
      launchedHelper: false,
      openedSettings: false,
      permissions: missingAccessibility.permissions
    })
  }
  expect(spawn).not.toHaveBeenCalled()
})

it('keeps one setup helper active and never reopens it on a timer after dismissal', async () => {
  const results = await Promise.all([
    callPermissions({ openSetup: true }),
    callPermissions({ openSetup: true, id: 'accessibility' })
  ])
  expect(results.filter((result) => result.launchedHelper)).toHaveLength(1)
  expect(results.filter((result) => result.launchSuppressed === 'active')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await callPermissions({ openSetup: true })).toHaveProperty('launchSuppressed', 'active')
  expect(spawn).toHaveBeenCalledTimes(1)

  spawn.mock.results[0].value.emit('exit', 0)
  expect(await callPermissions({ openSetup: true })).toHaveProperty('launchSuppressed', 'cooldown')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(spawn).toHaveBeenCalledTimes(1)

  const reopened = await callPermissions({ openSetup: true, id: 'accessibility' })
  expect(reopened).toMatchObject({ launchedHelper: true, openedSettings: true })
  expect(spawn).toHaveBeenLastCalledWith(
    '/test/Knotport Computer Use.app/Contents/MacOS/knotport-computer-use-macos',
    ['--permission', 'accessibility'],
    { detached: true, stdio: 'ignore' }
  )
})

it('skips setup when the CLI-requested permission is already granted', async () => {
  const result = await callPermissions({ openSetup: true, id: 'screenshots', skipGranted: true })
  expect(result.launchedHelper).toBe(false)
  expect(spawn).not.toHaveBeenCalled()
})
