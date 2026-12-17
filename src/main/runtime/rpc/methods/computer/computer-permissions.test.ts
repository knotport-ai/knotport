import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ComputerUsePermissionStatusResult } from '../../../../../shared/computer/computer-use-permissions-types'
import type { RpcContext } from '../../core'
import type { RpcCallerIdentity } from '../../callers/rpc-caller-identity'

const { spawn, readStatus } = vi.hoisted(() => ({ spawn: vi.fn(), readStatus: vi.fn() }))

vi.mock('node:child_process', () => ({ spawn }))
vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('../../../../i18n/main-i18n', () => ({ mainI18n: { language: 'en' } }))
vi.mock('@knotport/process-host', () => ({ runProcess: vi.fn() }))
vi.mock('../../../../computer/sidecar-transport/sidecar-client', () => ({}))
vi.mock('../../../../computer/computer-team-policy', () => ({
  assertTeamAllowsComputerUse: vi.fn()
}))
vi.mock('../../../../computer/macos-native/macos-native-provider-paths', () => ({
  resolveMacOSComputerUseAppPath: () => '/test/Knotport Computer Use.app',
  resolveMacOSComputerUseExecutablePath: () => '/test/knotport-computer-use-macos'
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

function setupChild(acknowledge = true) {
  const helper = Object.assign(new EventEmitter(), {
    unref: vi.fn(),
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
    stdout: new PassThrough()
  })
  queueMicrotask(() => {
    helper.emit('spawn')
    if (acknowledge) {
      helper.stdout.write(Buffer.from([1]))
    }
  })
  return helper
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'darwin' })
  readStatus.mockReset().mockResolvedValue(missingAccessibility)
  spawn.mockReset().mockImplementation(() => setupChild())
})

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform)
  vi.useRealTimers()
})

async function callPermissions(params: unknown, caller: RpcCallerIdentity = { kind: 'local-cli' }) {
  const { COMPUTER_METHODS } = await import('./computer')
  const method = COMPUTER_METHODS.find((entry) => entry.name === 'computer.permissions')!
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The permission handler reads only the caller.
  return method.handler(method.params.parse(params), { caller } as RpcContext)
}

async function desktopOpen() {
  const { registerComputerUsePermissionHandlers } =
    await import('../../../../ipc/computer-use-permissions')
  const handle = vi.fn()
  registerComputerUsePermissionHandlers({ handle })
  const open = handle.mock.calls.find(([name]) => name === 'computerUsePermissions:openSetup')![1]
  return (id: string) => open({}, { id })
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

it('uses only the silent native probe to check macOS grants', async () => {
  const { runProcess } = await import('@knotport/process-host')
  const { getComputerUsePermissionStatus } =
    await import('../../../../computer/macos-permissions/macos-computer-use-permission-status')
  vi.mocked(runProcess).mockResolvedValueOnce({
    code: 0,
    signal: null,
    stdout: '{}',
    stderr: '',
    timedOut: false
  })
  await getComputerUsePermissionStatus()
  expect(runProcess).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      args: ['--permission-status']
    })
  )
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
    { detached: true, stdio: ['ignore', 'pipe', 'ignore'] }
  )
})

it('skips setup when the CLI-requested permission is already granted', async () => {
  const result = await callPermissions({ openSetup: true, id: 'screenshots', skipGranted: true })
  expect(result.launchedHelper).toBe(false)
  expect(spawn).not.toHaveBeenCalled()
})

it.each(['accessibility', 'screenshots'])(
  'reopens %s from Settings even with a hidden Accessibility helper',
  async (id) => {
    const open = await desktopOpen()
    await open('accessibility')
    const first = spawn.mock.results[0].value
    expect(await open(id)).toMatchObject({ openedSettings: true, permissionId: id })
    expect(first.kill).toHaveBeenCalledOnce()
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(spawn.mock.calls[1][1]).toEqual(['--permission', id, '--locale', 'en'])
    // A delayed exit of the replaced process must not clear the new one.
    first.emit('exit', null, 'SIGTERM')
    expect(await callPermissions({ openSetup: true, id })).toHaveProperty(
      'launchSuppressed',
      'active'
    )
    expect(spawn).toHaveBeenCalledTimes(2)
  }
)

it('allows UI retries during dismissal cooldown but still suppresses CLI requests', async () => {
  const params = { openSetup: true, id: 'accessibility' }
  await callPermissions(params)
  spawn.mock.results[0].value.emit('exit', 0)
  expect(await callPermissions(params)).toHaveProperty('launchSuppressed', 'cooldown')
  expect(await callPermissions(params, { kind: 'desktop' })).toHaveProperty('openedSettings', true)
  expect(
    await callPermissions(params, { kind: 'paired-device', deviceId: 'test', agent: true })
  ).toHaveProperty('launchSuppressed', 'active')
  expect(spawn).toHaveBeenCalledTimes(2)
})

it('reports native failure before acknowledgement and permits immediate retry', async () => {
  const open = await desktopOpen()
  spawn.mockImplementationOnce(() => {
    const helper = setupChild(false)
    queueMicrotask(() => helper.emit('exit', 1))
    return helper
  })
  await expect(open('accessibility')).rejects.toThrow('exited before opening System Settings')
  await expect(open('screenshots')).resolves.toHaveProperty('openedSettings', true)
})

it('leaves a running helper alone when the session locks before a Settings retry', async () => {
  const open = await desktopOpen()
  await open('accessibility')
  readStatus.mockResolvedValueOnce({ ...missingAccessibility, sessionLocked: true })
  await expect(open('screenshots')).rejects.toMatchObject({ code: 'screen_locked' })
  expect(spawn).toHaveBeenCalledTimes(1)
  expect(spawn.mock.results[0].value.kill).not.toHaveBeenCalled()
})

it('bounds an unacknowledged launch and recovers without a deferred popup', async () => {
  const open = await desktopOpen()
  const started = Promise.withResolvers<void>()
  spawn.mockImplementationOnce(() => {
    started.resolve()
    return setupChild(false)
  })
  const result = expect(open('screenshots')).rejects.toThrow('Timed out')
  await started.promise
  await vi.advanceTimersByTimeAsync(15_000)
  await result
  expect(spawn.mock.results[0].value.kill).toHaveBeenCalledWith('SIGKILL')
  expect(spawn).toHaveBeenCalledTimes(1)
  await expect(open('screenshots')).resolves.toHaveProperty('openedSettings', true)
})
