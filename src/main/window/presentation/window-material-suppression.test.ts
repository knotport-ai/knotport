import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { SIDEBAR_VIBRANCY_CHANGED_CHANNEL } from '../../../shared/app-lifecycle/windows/window-material'
import {
  CLEAR_WINDOW_BACKGROUND,
  DARK_WINDOW_BACKGROUND,
  LIGHT_WINDOW_BACKGROUND,
  MAC_BLUR_VIBRANCY,
  MAC_SIDEBAR_VIBRANCY,
  resolveOpaqueWindowBackground
} from './window-material-options'
import {
  bindWindowMaterialFullscreenLifecycle,
  rememberWindowMaterial,
  setWindowFullScreenMaterialSuppressed,
  setWindowMaterialSuppressed,
  syncWindowMaterialState
} from './window-material-suppression'

function createFakeWindow(initialFullScreen = false): {
  window: BrowserWindow
  emitter: EventEmitter
  setVibrancy: ReturnType<typeof vi.fn>
  setBackgroundColor: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
  setFullScreenState: (value: boolean) => void
} {
  let fullScreen = initialFullScreen
  const emitter = new EventEmitter()
  const setVibrancy = vi.fn()
  const setBackgroundColor = vi.fn()
  const send = vi.fn()
  const fake = Object.assign(emitter, {
    isDestroyed: () => false,
    isFullScreen: () => fullScreen,
    setVibrancy,
    setBackgroundColor,
    webContents: {
      isDestroyed: () => false,
      send
    }
  })
  return {
    window: fake as unknown as BrowserWindow,
    emitter,
    setVibrancy,
    setBackgroundColor,
    send,
    setFullScreenState: (value: boolean) => {
      fullScreen = value
    }
  }
}

describe('macOS sidebar vibrancy suppression lifecycle', () => {
  it('keeps sidebar vibrancy continuously active during windowed resize, move, zoom/maximize, and dom-ready sync', () => {
    const { window, emitter, setVibrancy, setBackgroundColor, send } = createFakeWindow(false)
    rememberWindowMaterial(window, 'off', true, () => LIGHT_WINDOW_BACKGROUND)
    const dispose = bindWindowMaterialFullscreenLifecycle(window, 'darwin')

    syncWindowMaterialState(window, 'darwin')
    emitter.emit('will-resize')
    emitter.emit('resize')
    emitter.emit('resized')
    emitter.emit('move')
    emitter.emit('maximize')
    emitter.emit('unmaximize')

    expect(setVibrancy).not.toHaveBeenCalled()
    expect(setBackgroundColor).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, true)
    dispose()
  })

  it('switches sidebar vibrancy to opaque with matching backgroundColor and renderer state on fullscreen entry and restores on exit', () => {
    const { window, emitter, setVibrancy, setBackgroundColor, send } = createFakeWindow(false)
    rememberWindowMaterial(window, 'off', true, () => LIGHT_WINDOW_BACKGROUND)
    const dispose = bindWindowMaterialFullscreenLifecycle(window, 'darwin')

    emitter.emit('enter-full-screen')
    expect(setVibrancy).toHaveBeenLastCalledWith(null)
    expect(setBackgroundColor).toHaveBeenLastCalledWith(LIGHT_WINDOW_BACKGROUND)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, false)

    emitter.emit('leave-full-screen')
    expect(setBackgroundColor).toHaveBeenLastCalledWith(CLEAR_WINDOW_BACKGROUND)
    expect(setVibrancy).toHaveBeenLastCalledWith(MAC_SIDEBAR_VIBRANCY)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, true)
    expect(setVibrancy).toHaveBeenCalledTimes(2)
    expect(setBackgroundColor).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('updates opaque backgroundColor on Light/Dark switches while suppressed without toggling vibrancy', () => {
    let shouldUseDarkColors = false
    const themeEmitter = new EventEmitter()
    const { window, emitter, setVibrancy, setBackgroundColor, send } = createFakeWindow(false)
    rememberWindowMaterial(window, 'off', true, () =>
      resolveOpaqueWindowBackground(shouldUseDarkColors)
    )
    const dispose = bindWindowMaterialFullscreenLifecycle(window, 'darwin', themeEmitter)

    // Theme changes while vibrancy is active must not call setVibrancy or setBackgroundColor.
    shouldUseDarkColors = true
    themeEmitter.emit('updated')
    expect(setVibrancy).not.toHaveBeenCalled()
    expect(setBackgroundColor).not.toHaveBeenCalled()

    // Enter fullscreen in Dark mode -> opaque dark backing.
    emitter.emit('enter-full-screen')
    expect(setVibrancy).toHaveBeenCalledTimes(1)
    expect(setVibrancy).toHaveBeenLastCalledWith(null)
    expect(setBackgroundColor).toHaveBeenLastCalledWith(DARK_WINDOW_BACKGROUND)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, false)

    // Switch to Light while still in fullscreen -> opaque light backing, no setVibrancy churn.
    shouldUseDarkColors = false
    themeEmitter.emit('updated')
    expect(setVibrancy).toHaveBeenCalledTimes(1)
    expect(setBackgroundColor).toHaveBeenLastCalledWith(LIGHT_WINDOW_BACKGROUND)

    // Exit fullscreen -> CLEAR backing + vibrancy restored.
    emitter.emit('leave-full-screen')
    expect(setBackgroundColor).toHaveBeenLastCalledWith(CLEAR_WINDOW_BACKGROUND)
    expect(setVibrancy).toHaveBeenLastCalledWith(MAC_SIDEBAR_VIBRANCY)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, true)
    dispose()
  })

  it('preserves theme-background suppression across fullscreen exit until theme background clears', () => {
    const { window, setVibrancy, setBackgroundColor, send } = createFakeWindow(false)
    rememberWindowMaterial(window, 'off', true, () => LIGHT_WINDOW_BACKGROUND)

    setWindowMaterialSuppressed(window, true, 'darwin')
    expect(setVibrancy).toHaveBeenCalledTimes(1)
    expect(setVibrancy).toHaveBeenLastCalledWith(null)
    expect(setBackgroundColor).toHaveBeenLastCalledWith(LIGHT_WINDOW_BACKGROUND)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, false)

    setWindowFullScreenMaterialSuppressed(window, true, 'darwin')
    expect(setVibrancy).toHaveBeenCalledTimes(1)

    setWindowFullScreenMaterialSuppressed(window, false, 'darwin')
    expect(setVibrancy).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, false)

    setWindowMaterialSuppressed(window, false, 'darwin')
    expect(setVibrancy).toHaveBeenCalledTimes(2)
    expect(setBackgroundColor).toHaveBeenLastCalledWith(CLEAR_WINDOW_BACKGROUND)
    expect(setVibrancy).toHaveBeenLastCalledWith(MAC_SIDEBAR_VIBRANCY)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, true)
  })

  it('re-syncs renderer vibrancy state after reload while in fullscreen without duplicate native calls', () => {
    const { window, emitter, setVibrancy, setBackgroundColor, send, setFullScreenState } =
      createFakeWindow(false)
    rememberWindowMaterial(window, 'off', true, () => LIGHT_WINDOW_BACKGROUND)
    const dispose = bindWindowMaterialFullscreenLifecycle(window, 'darwin')

    setFullScreenState(true)
    emitter.emit('enter-full-screen')
    expect(setVibrancy).toHaveBeenCalledTimes(1)
    expect(setBackgroundColor).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)

    syncWindowMaterialState(window, 'darwin')
    expect(setVibrancy).toHaveBeenCalledTimes(1)
    expect(setBackgroundColor).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, false)
    dispose()
  })

  it('suppresses and restores full-window blur vibrancy across fullscreen transitions', () => {
    const { window, emitter, setVibrancy, setBackgroundColor, send } = createFakeWindow(false)
    rememberWindowMaterial(window, 'blur', true, () => DARK_WINDOW_BACKGROUND)
    const dispose = bindWindowMaterialFullscreenLifecycle(window, 'darwin')

    emitter.emit('enter-full-screen')
    expect(setVibrancy).toHaveBeenLastCalledWith(null)
    expect(setBackgroundColor).toHaveBeenLastCalledWith(DARK_WINDOW_BACKGROUND)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, false)

    emitter.emit('leave-full-screen')
    expect(setBackgroundColor).toHaveBeenLastCalledWith(CLEAR_WINDOW_BACKGROUND)
    expect(setVibrancy).toHaveBeenLastCalledWith(MAC_BLUR_VIBRANCY)
    expect(send).toHaveBeenLastCalledWith(SIDEBAR_VIBRANCY_CHANGED_CHANNEL, true)
    dispose()
  })

  it('does not toggle vibrancy or backgroundColor on non-darwin platforms', () => {
    const { window, emitter, setVibrancy, setBackgroundColor, send } = createFakeWindow(false)
    rememberWindowMaterial(window, 'off', true, () => LIGHT_WINDOW_BACKGROUND)
    const dispose = bindWindowMaterialFullscreenLifecycle(window, 'win32')

    emitter.emit('enter-full-screen')
    emitter.emit('leave-full-screen')
    setWindowFullScreenMaterialSuppressed(window, true, 'linux')
    setWindowMaterialSuppressed(window, true, 'win32')
    syncWindowMaterialState(window, 'win32')

    expect(setVibrancy).not.toHaveBeenCalled()
    expect(setBackgroundColor).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    dispose()
  })
})
