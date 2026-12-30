import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, powerMonitor } from 'electron'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readActiveRuntimeRestart } from '../../../cli/runtime/connection/runtime-restart-wait'
import type * as RestartMarkerFile from '../../runtime/rpc/server/runtime-restart-marker-file'
import { installMainWindowCloseLifecycle } from '../../window/main-window/main-window-close-lifecycle'
import { mainProcessState } from '../main-process-state'
import { recoverFromCancelledQuit } from './cancelled-quit'
import { installMainProcessQuitHandlers } from './main-process-quit'
import {
  isProcessQuitRequested,
  markProcessQuitRequested,
  quitProcess
} from './process-quit-request'
import { quitTeardownStartGate } from './quit-teardown-start-gate'
import { relaunchFromRendererRequest, restartFromUserCommand } from './user-restart'

/**
 * Quits like Electron: before-quit, then every window, and will-quit once they have all closed. A
 * window that stays open ends the quit, so closing it later only reports that no window is left.
 */
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  const open = new Set<BrowserWindow>()
  let quitting = false
  const emit = (target: InstanceType<typeof EventEmitter>, name: string): boolean => {
    const event = {
      defaultPrevented: false,
      preventDefault: () => {
        event.defaultPrevented = true
      }
    }
    target.emit(name, event)
    return !event.defaultPrevented
  }
  const electronApp = Object.assign(new EventEmitter(), {
    isPackaged: true,
    getPath: () => '/fixture',
    getVersion: () => '0.1.10',
    commandLine: { appendSwitch: () => {}, getSwitchValue: () => '', hasSwitch: () => false },
    relaunch: vi.fn<() => void>(),
    exit: vi.fn<() => void>(),
    whenReady: async () => {},
    quit: vi.fn<() => void>(() => {
      quitting = emit(electronApp, 'before-quit')
      if (!quitting) {
        return
      }
      if (open.size === 0) {
        quitting = emit(electronApp, 'will-quit')
      }
      for (const window of open) {
        window.close()
      }
    })
  })
  class BrowserWindow extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), {
      id: 7,
      send: vi.fn(),
      isCrashed: () => false,
      isDestroyed: () => false
    })
    constructor() {
      super()
      open.add(this)
    }
    isDestroyed = (): boolean => !open.has(this)
    close(): void {
      if (!emit(this, 'close')) {
        quitting = false
        return
      }
      open.delete(this)
      this.emit('closed')
      if (quitting) {
        quitting = emit(electronApp, 'will-quit')
      } else {
        electronApp.emit('window-all-closed')
      }
    }
  }
  return {
    app: electronApp,
    BrowserWindow,
    ipcMain: Object.assign(new EventEmitter(), { handle: () => {}, removeHandler: () => {} }),
    Menu: {},
    Notification: class {},
    powerMonitor: new EventEmitter()
  }
})
const { profile, announce, installUpdateOnRestart } = vi.hoisted(() => ({
  profile: { path: '', written: Promise.resolve() },
  /** Runs right after app.relaunch, so it also tells whether the app is set to open again. */
  announce: vi.fn<() => void>(),
  installUpdateOnRestart: vi.fn<(restart: () => void) => boolean>()
}))
vi.mock('./app-relaunch', async () => {
  const { writeRuntimeRestartMarker } = await vi.importActual<typeof RestartMarkerFile>(
    '../../runtime/rpc/server/runtime-restart-marker-file'
  )
  return {
    relaunchApp: () => app.relaunch(),
    announceRuntimeRelaunch: () => {
      announce()
      profile.written = writeRuntimeRestartMarker(profile.path, 'relaunch')
      return profile.written
    },
    runBeforeRelaunchCleanup: async (cleanup?: () => void | Promise<void>) => cleanup?.()
  }
})
vi.mock('../../updater/updater-service-slot', () => ({
  applyTeamPolicyBeforeQuit: () => {},
  installPublicUpdateOnRestart: installUpdateOnRestart,
  isQuittingForUpdate: () => false
}))
vi.mock('../../core-desktop/desktop-core-quit-fence', () => ({ fenceDesktopCore: () => {} }))
// What closes after the windows is not under test; the app has begun to exit by then.
vi.mock('../../core-desktop/desktop-core-shutdown', () => new Promise(() => {}))

const RENDERER = { sender: { id: 7 } }

function openWindow(): BrowserWindow {
  const window = new BrowserWindow()
  const lifecycle = installMainWindowCloseLifecycle({
    mainWindow: window,
    rendererWebContentsId: 7,
    nativeSettings: null,
    opts: {
      getIsQuitting: () => mainProcessState.isQuitting,
      onQuitAborted: recoverFromCancelledQuit
    },
    state: {
      clearInitialRevealFallbackTimer: () => {},
      dispose: () => {},
      freezeBoundsOnQuit: () => {},
      isWindowClosing: () => false,
      resumeBoundsPersistence: () => {}
    },
    focus: {
      dispose: () => {},
      isFloatingPanelFocused: () => false,
      isFloatingTerminalInputFocused: () => false,
      isMarkdownEditorFocused: () => false,
      isRendererProcessGone: () => false,
      isShortcutRecorderFocused: () => false,
      isTerminalInputFocused: () => false,
      notifySystemResume: () => {}
    }
  })
  window.on('closed', () => lifecycle.dispose())
  // The page has received the request and shows its save prompt.
  vi.mocked(window.webContents.send).mockImplementation((channel, request) => {
    if (channel === 'window:close-requested') {
      ipcMain.emit('window:close-request-received', RENDERER, request.requestId)
    }
  })
  return window
}

async function restart(): Promise<void> {
  await restartFromUserCommand()
  await vi.advanceTimersByTimeAsync(150)
}

/** What a CLI command in a surviving terminal finds once Knotport stops answering. */
const announcedRestart = () => readActiveRuntimeRestart(profile.path)

let window: BrowserWindow

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

// Resolves only after Electron is ready and the signals are taken over.
beforeAll(async () => {
  installMainProcessQuitHandlers()
  await app.whenReady()
})

afterAll(() => {
  for (const signal of SIGNALS) {
    process.removeListener(signal, quitProcess)
  }
})

beforeEach(async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'cancelled-quit-'))
  vi.useFakeTimers()
  window = openWindow()
})

afterEach(async () => {
  recoverFromCancelledQuit()
  ipcMain.emit('window:confirm-close', RENDERER)
  powerMonitor.removeAllListeners()
  quitTeardownStartGate.resetForTests()
  vi.clearAllMocks()
  installUpdateOnRestart.mockReset()
  vi.useRealTimers()
  await profile.written
  await rm(profile.path, { recursive: true, force: true })
})

it('forgets a restart whose save prompt was cancelled, so a later quit only quits', async () => {
  await restart()
  expect(app.quit).toHaveBeenCalledOnce()
  expect(isProcessQuitRequested()).toBe(true)
  expect(app.relaunch).not.toHaveBeenCalled()

  ipcMain.emit('window:close-cancelled', RENDERER)
  expect(window.isDestroyed()).toBe(false)
  expect(isProcessQuitRequested()).toBe(false)
  expect(mainProcessState.isQuitting).toBe(false)

  app.quit()
  ipcMain.emit('window:confirm-close', RENDERER)
  expect(window.isDestroyed()).toBe(true)
  expect(quitTeardownStartGate.hasStarted()).toBe(true)
  expect(app.relaunch).not.toHaveBeenCalled()
})

// One process arms one app.relaunch, so only the first test that reopens the app can count it.
it('opens the app again once, after the save prompt is confirmed', async () => {
  await restart()
  ipcMain.emit('window:close-cancelled', RENDERER)
  await restart()
  expect(app.relaunch).not.toHaveBeenCalled()
  ipcMain.emit('window:confirm-close', RENDERER)
  expect(app.relaunch).toHaveBeenCalledOnce()
  // Teardown quits a second time once it has finished.
  app.emit('will-quit', { preventDefault: () => {} })
  await restart()
  expect(app.relaunch).toHaveBeenCalledOnce()
})

it('announces a restart to CLI callers only once no save prompt can cancel it', async () => {
  await restart()
  expect(await announcedRestart()).toBeNull()
  ipcMain.emit('window:close-cancelled', RENDERER)
  app.quit()
  ipcMain.emit('window:confirm-close', RENDERER)
  expect(quitTeardownStartGate.hasStarted()).toBe(true)
  expect(announce).not.toHaveBeenCalled()

  recoverFromCancelledQuit()
  quitTeardownStartGate.resetForTests()
  window = openWindow()
  await restart()
  ipcMain.emit('window:confirm-close', RENDERER)
  await profile.written
  expect((await announcedRestart())?.reason).toBe('relaunch')
})

const finalExits: Record<string, () => void> = {
  'a system shutdown': () => powerMonitor.emit('shutdown'),
  'SIGTERM to the desktop app': () => process.emit('SIGTERM', 'SIGTERM'),
  // Cmd+Q, the Dock and a logout reach the app as nothing but this.
  'another quit': () => app.quit()
}
describe.each(Object.keys(finalExits))('%s', (cause) => {
  beforeEach(() => {
    // The updater listens for a shutdown the same way.
    powerMonitor.on('shutdown', markProcessQuitRequested)
    // The update could not install, so the restart it held goes on without it.
    installUpdateOnRestart.mockImplementation((fallback) => {
      fallback()
      return true
    })
  })

  it('takes back a restart whose save prompt is still open', async () => {
    await restart()
    expect(isProcessQuitRequested()).toBe(true)
    finalExits[cause]?.()
    ipcMain.emit('window:confirm-close', RENDERER)
    expect(quitTeardownStartGate.hasStarted()).toBe(true)
    expect(announce).not.toHaveBeenCalled()
  })

  it('takes back a restart that is still preparing', async () => {
    const cleaned = Promise.withResolvers<void>()
    await restartFromUserCommand(() => cleaned.promise)
    finalExits[cause]?.()
    cleaned.resolve()
    await vi.advanceTimersByTimeAsync(150)
    ipcMain.emit('window:confirm-close', RENDERER)
    expect(announce).not.toHaveBeenCalled()
  })

  it('never quits again for a restart that finishes preparing once the quit was cancelled', async () => {
    const cleaned = Promise.withResolvers<void>()
    await restartFromUserCommand(() => cleaned.promise)
    finalExits[cause]?.()
    const quits = vi.mocked(app.quit).mock.calls.length
    ipcMain.emit('window:close-cancelled', RENDERER)
    cleaned.resolve()
    await vi.advanceTimersByTimeAsync(5000)
    expect(app.quit).toHaveBeenCalledTimes(quits)
    expect(window.isDestroyed()).toBe(false)
    expect(announce).not.toHaveBeenCalled()
  })

  it('leaves a restart asked for afterwards alone', async () => {
    finalExits[cause]?.()
    ipcMain.emit('window:close-cancelled', RENDERER)
    await restart()
    ipcMain.emit('window:confirm-close', RENDERER)
    expect(announce).toHaveBeenCalledOnce()
  })
})

it('neither exits nor reopens for a relaunch of the page that a cancelled quit ended', async () => {
  const cleaned = Promise.withResolvers<void>()
  const relaunch = relaunchFromRendererRequest({ onBeforeRelaunch: () => cleaned.promise })
  app.quit()
  ipcMain.emit('window:close-cancelled', RENDERER)
  // Asking again must not join the relaunch that was just ended.
  await restart()
  expect(app.quit).toHaveBeenCalledTimes(2)
  ipcMain.emit('window:close-cancelled', RENDERER)
  cleaned.resolve()
  await relaunch
  await vi.advanceTimersByTimeAsync(5000)
  expect(app.exit).not.toHaveBeenCalled()
  expect(app.quit).toHaveBeenCalledTimes(2)
  expect(announce).not.toHaveBeenCalled()
})

it('takes every signal over from Electron, and asks again for each one', () => {
  for (const signal of SIGNALS) {
    process.emit(signal, signal)
    expect(isProcessQuitRequested()).toBe(true)
    ipcMain.emit('window:close-cancelled', RENDERER)
    expect(isProcessQuitRequested()).toBe(false)
  }
  expect(app.quit).toHaveBeenCalledTimes(SIGNALS.length)
  expect(window.isDestroyed()).toBe(false)
})

it('forgets a restart that the page itself refused to unload for', async () => {
  await restart()
  window.webContents.emit('will-prevent-unload', {})
  expect(isProcessQuitRequested()).toBe(false)
  app.quit()
  ipcMain.emit('window:confirm-close', RENDERER)
  expect(announce).not.toHaveBeenCalled()
})

it('clears the mark of a signal whose quit was cancelled', () => {
  quitProcess()
  expect(isProcessQuitRequested()).toBe(true)
  ipcMain.emit('window:close-cancelled', RENDERER)
  expect(isProcessQuitRequested()).toBe(false)
})
