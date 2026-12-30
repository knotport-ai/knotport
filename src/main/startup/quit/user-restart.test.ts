import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProcessQuitRequest from './process-quit-request'
import type * as UserRestart from './user-restart'

const mocks = vi.hoisted(() => ({
  installPublicUpdateOnRestart: vi.fn<(restart: () => void) => boolean>(),
  relaunchApp: vi.fn<(reason: string) => void>(),
  quit: vi.fn<() => void>(),
  exit: vi.fn<(code: number) => void>(),
  destroySystemTray: vi.fn<() => void>(),
  announceRuntimeRelaunch: vi.fn<() => Promise<void>>(),
  teardownStarted: vi.fn<() => boolean>()
}))

vi.mock('electron', () => ({ app: { exit: mocks.exit, quit: mocks.quit } }))
vi.mock('../../tray/system-tray', () => ({ destroySystemTray: mocks.destroySystemTray }))
vi.mock('../../updater/updater-service-slot', () => ({
  installPublicUpdateOnRestart: mocks.installPublicUpdateOnRestart
}))
vi.mock('./quit-teardown-start-gate', () => ({
  quitTeardownStartGate: { hasStarted: mocks.teardownStarted }
}))
vi.mock('./app-relaunch', () => ({
  relaunchApp: mocks.relaunchApp,
  announceRuntimeRelaunch: mocks.announceRuntimeRelaunch,
  runBeforeRelaunchCleanup: async (cleanup?: () => void | Promise<void>) => cleanup?.()
}))

let relaunchFromRendererRequest: typeof UserRestart.relaunchFromRendererRequest
let restartFromUserCommand: typeof UserRestart.restartFromUserCommand
/** What will-quit runs. Until then a save prompt can still cancel the quit. */
let everyWindowClosed: typeof ProcessQuitRequest.commitProcessQuit

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  // A process arms one relaunch, so each test starts a new one.
  vi.resetModules()
  ;({ relaunchFromRendererRequest, restartFromUserCommand } = await import('./user-restart'))
  ;({ commitProcessQuit: everyWindowClosed } = await import('./process-quit-request'))
})
afterEach(() => vi.useRealTimers())

it('relaunches when no update is waiting', async () => {
  mocks.installPublicUpdateOnRestart.mockReturnValue(false)
  const cleanup = vi.fn<() => void>()
  await restartFromUserCommand(cleanup)
  await vi.runAllTimersAsync()
  expect(cleanup).toHaveBeenCalledOnce()
  expect(mocks.quit).toHaveBeenCalledOnce()
  expect(mocks.relaunchApp).not.toHaveBeenCalled()
  everyWindowClosed()
  expect(mocks.relaunchApp).toHaveBeenCalledExactlyOnceWith('admin-restart')
})

it('leaves the restart to a waiting update and relaunches only if it cannot install', async () => {
  mocks.installPublicUpdateOnRestart.mockReturnValue(true)
  await restartFromUserCommand()
  await vi.runAllTimersAsync()
  expect(mocks.relaunchApp).not.toHaveBeenCalled()

  mocks.installPublicUpdateOnRestart.mock.calls[0]?.[0]()
  await vi.runAllTimersAsync()
  expect(mocks.quit).toHaveBeenCalledOnce()
  everyWindowClosed()
  expect(mocks.relaunchApp).toHaveBeenCalledOnce()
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

  it('installs a downloaded update instead, and quits with its prompts if the install gives up', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValue(true)
    await relaunchFromRendererRequest(cleanup)
    await vi.runAllTimersAsync()
    // The update's own quit runs will-quit, so nothing exits early or cleans up twice.
    expect(cleanup.onBeforeRelaunch).not.toHaveBeenCalled()
    expect(mocks.relaunchApp).not.toHaveBeenCalled()
    expect(mocks.exit).not.toHaveBeenCalled()

    mocks.installPublicUpdateOnRestart.mock.calls[0]?.[0]()
    await vi.runAllTimersAsync()
    expect(cleanup.onBeforeRelaunch).toHaveBeenCalledOnce()
    expect(mocks.quit).toHaveBeenCalledOnce()
    expect(mocks.relaunchApp).not.toHaveBeenCalled()
    everyWindowClosed()
    expect(mocks.relaunchApp).toHaveBeenCalledExactlyOnceWith('renderer-request')
    // app.exit would skip the prompt for anything typed while the install ran, and run will-quit's cleanup twice.
    expect(mocks.exit).not.toHaveBeenCalled()
    expect(cleanup.onBeforeRelaunchExit).not.toHaveBeenCalled()
  })

  it('leaves the exit to a quit that is already tearing down', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValue(false)
    mocks.teardownStarted.mockReturnValue(true)
    await relaunchFromRendererRequest(cleanup)
    await vi.runAllTimersAsync()
    expect(mocks.relaunchApp).toHaveBeenCalledOnce()
    expect(mocks.exit).not.toHaveBeenCalled()
  })
})

describe('restarts that overlap', () => {
  it('share the first one, and never start an install behind it', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValueOnce(false).mockReturnValue(true)
    const cleaned = Promise.withResolvers<void>()
    const first = restartFromUserCommand(() => cleaned.promise)
    const second = relaunchFromRendererRequest()
    cleaned.resolve()
    await Promise.all([first, second])
    // The renderer paints Restarting in this gap, and can still ask again.
    await restartFromUserCommand()
    await vi.runAllTimersAsync()
    expect(mocks.installPublicUpdateOnRestart).toHaveBeenCalledOnce()
    expect(mocks.quit).toHaveBeenCalledOnce()
    everyWindowClosed()
    expect(mocks.relaunchApp).toHaveBeenCalledExactlyOnceWith('admin-restart')
    expect(mocks.exit).not.toHaveBeenCalled()
  })

  it('open the app once, even when one arrives while the first already exits', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValue(false)
    await restartFromUserCommand()
    await vi.runAllTimersAsync()
    await restartFromUserCommand()
    await vi.runAllTimersAsync()
    everyWindowClosed()
    mocks.teardownStarted.mockReturnValue(true)
    await restartFromUserCommand()
    await vi.runAllTimersAsync()
    expect(mocks.quit).toHaveBeenCalledTimes(3)
    expect(mocks.relaunchApp).toHaveBeenCalledOnce()
  })

  it('can start again after one that failed to prepare', async () => {
    mocks.installPublicUpdateOnRestart.mockReturnValue(false)
    const failing = { onBeforeRelaunch: () => Promise.reject(new Error('disk full')) }
    await expect(relaunchFromRendererRequest(failing)).rejects.toThrow('disk full')
    await restartFromUserCommand()
    await vi.runAllTimersAsync()
    everyWindowClosed()
    expect(mocks.relaunchApp).toHaveBeenCalledOnce()
  })
})
