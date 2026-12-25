import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { relaunchFromRendererRequest, restartFromUserCommand } from './user-restart'

const mocks = vi.hoisted(() => ({
  installPublicUpdateOnRestart: vi.fn<(restart: () => void) => boolean>(),
  relaunchApp: vi.fn<(reason: string) => void>(),
  quitProcess: vi.fn<() => void>(),
  exit: vi.fn<(code: number) => void>(),
  destroySystemTray: vi.fn<() => void>()
}))

vi.mock('electron', () => ({ app: { exit: mocks.exit } }))
vi.mock('../../tray/system-tray', () => ({ destroySystemTray: mocks.destroySystemTray }))
vi.mock('../../updater/updater-service-slot', () => ({
  installPublicUpdateOnRestart: mocks.installPublicUpdateOnRestart
}))
vi.mock('./process-quit-request', () => ({ quitProcess: mocks.quitProcess }))
vi.mock('./app-relaunch', () => ({
  relaunchApp: mocks.relaunchApp,
  announceRuntimeRelaunch: async () => {},
  runBeforeRelaunchCleanup: async (cleanup?: () => void | Promise<void>) => cleanup?.()
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})
afterEach(() => vi.useRealTimers())

it('relaunches when no update is waiting', async () => {
  mocks.installPublicUpdateOnRestart.mockReturnValue(false)
  const cleanup = vi.fn<() => void>()
  await restartFromUserCommand(cleanup)
  await vi.runAllTimersAsync()
  expect(cleanup).toHaveBeenCalledOnce()
  expect(mocks.relaunchApp).toHaveBeenCalledExactlyOnceWith('admin-restart')
  expect(mocks.quitProcess).toHaveBeenCalledOnce()
})

it('leaves the restart to a waiting update and relaunches only if it cannot install', async () => {
  mocks.installPublicUpdateOnRestart.mockReturnValue(true)
  await restartFromUserCommand()
  await vi.runAllTimersAsync()
  expect(mocks.relaunchApp).not.toHaveBeenCalled()

  mocks.installPublicUpdateOnRestart.mock.calls[0]?.[0]()
  await vi.runAllTimersAsync()
  expect(mocks.relaunchApp).toHaveBeenCalledOnce()
  expect(mocks.quitProcess).toHaveBeenCalledOnce()
})

describe('a relaunch the renderer asks for', () => {
  const cleanup = {
    onBeforeRelaunch: vi.fn<() => void>(),
    onBeforeRelaunchExit: vi.fn<() => void>()
  }

  it('exits and relaunches when no update is waiting', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValue(false)
    await relaunchFromRendererRequest(cleanup)
    await vi.runAllTimersAsync()
    expect(cleanup.onBeforeRelaunch).toHaveBeenCalledOnce()
    expect(cleanup.onBeforeRelaunchExit).toHaveBeenCalledOnce()
    expect(mocks.destroySystemTray).toHaveBeenCalledOnce()
    expect(mocks.relaunchApp).toHaveBeenCalledExactlyOnceWith('renderer-request')
    expect(mocks.exit).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('installs a downloaded update instead, and relaunches only if the install gives up', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValue(true)
    await relaunchFromRendererRequest(cleanup)
    await vi.runAllTimersAsync()
    // The update's own quit runs will-quit, so nothing exits early or cleans up twice.
    expect(cleanup.onBeforeRelaunch).not.toHaveBeenCalled()
    expect(mocks.relaunchApp).not.toHaveBeenCalled()
    expect(mocks.exit).not.toHaveBeenCalled()

    mocks.installPublicUpdateOnRestart.mock.calls[0]?.[0]()
    await vi.runAllTimersAsync()
    expect(cleanup.onBeforeRelaunchExit).toHaveBeenCalledOnce()
    expect(mocks.relaunchApp).toHaveBeenCalledExactlyOnceWith('renderer-request')
    expect(mocks.exit).toHaveBeenCalledExactlyOnceWith(0)
  })
})
