import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { restartFromUserCommand } from './user-restart'

const mocks = vi.hoisted(() => ({
  installPublicUpdateOnRestart: vi.fn<(restart: () => void) => boolean>(),
  relaunchApp: vi.fn<(reason: string) => void>(),
  quitProcess: vi.fn<() => void>()
}))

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
