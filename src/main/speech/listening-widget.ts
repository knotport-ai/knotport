import { BrowserWindow, screen } from 'electron'
import type { ListeningAction, ListeningWidget } from '../../shared/speech/listening'
import preload from './listening-widget-preload.cjs?asset'
import { page } from './listening-widget-page'

export function createListeningWidget(owner: BrowserWindow, onStop?: () => void) {
  let state: ListeningWidget | null = null
  let panel: BrowserWindow | null = null
  let position: Electron.Point | undefined
  let expanded = false
  let loaded = false
  let automatic = false
  const action = (name: ListeningAction, rowId?: string): void => {
    if (state && !owner.isDestroyed()) {
      owner.webContents.send('listening:control', state.id, name, ...(rowId ? [rowId] : []))
      if (name === 'stop') {
        onStop?.()
      }
    }
  }
  let captureCheck: ReturnType<typeof setInterval> | undefined
  function resetExpansion(): void {
    expanded = false
    clearInterval(captureCheck)
    captureCheck = undefined
  }
  let terminal: ReturnType<typeof setTimeout> | undefined
  const hide = (): void => {
    clearTimeout(terminal)
    terminal = undefined
    resetExpansion()
    const old = panel
    panel = null
    loaded = false
    if (old && !old.isDestroyed()) {
      old.destroy()
    }
  }
  // Content updates can arrive mid-drag, before Electron emits "moved".
  // Only initial placement, display changes and expansion own window geometry.
  const place = (): void => {
    if (!panel || !loaded || owner.isDestroyed()) {
      return
    }
    const area = (
      position
        ? screen.getDisplayNearestPoint(position)
        : screen.getDisplayMatching(owner.getBounds())
    ).workArea
    const width = 376
    const height = expanded ? 264 : 110
    const x = Math.max(
      area.x,
      Math.min(position?.x ?? area.x + area.width - width - 24, area.x + area.width - width)
    )
    const y = Math.max(area.y, Math.min(position?.y ?? area.y + 38, area.y + area.height - height))
    const current = panel.getBounds()
    if (
      current.x !== x ||
      current.y !== y ||
      current.width !== width ||
      current.height !== height
    ) {
      panel.setBounds({ x, y, width, height })
    }
  }
  const render = (): void => {
    if (!state || !panel || !loaded || owner.isDestroyed()) {
      return
    }
    panel.webContents.send('listening:render', {
      ...state,
      latest: expanded && state.stage !== 'provisional' ? state.latest : '',
      expanded
    })
    if (!panel.isVisible()) {
      panel.showInactive()
    }
    if (expanded && state.unread) {
      action('read')
    }
  }
  const show = (): void => {
    if (!state || owner.isDestroyed() || (!automatic && !state.floating)) {
      return
    }
    if (panel) {
      render()
      return
    }
    const widget = new BrowserWindow({
      width: 376,
      height: 110,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      fullscreenable: false,
      minimizable: false,
      maximizable: false,
      ...(process.platform === 'darwin'
        ? { vibrancy: 'popover' as const, visualEffectState: 'active' as const }
        : {}),
      webPreferences: {
        preload,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        devTools: false,
        partition: 'listening-widget'
      }
    })
    panel = widget
    // ScreenCaptureKit can capture protected windows. Collapse when focus leaves the
    // panel, including when the user switches to meeting or system sharing controls.
    widget.setContentProtection(true)
    if (process.platform === 'darwin') {
      widget.setAlwaysOnTop(true, 'floating')
      widget.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }
    const collapse = (): void => {
      if (widget === panel && expanded) {
        resetExpansion()
        place()
        render()
      }
    }
    widget.on('blur', collapse)
    const captured = (): boolean =>
      widget.webContents.isBeingCaptured() || owner.webContents.isBeingCaptured()

    widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    widget.webContents.on('will-navigate', (e) => e.preventDefault())
    widget.on('moved', () => {
      if (widget === panel) {
        const { x, y } = widget.getBounds()
        position = { x, y }
      }
    })
    widget.on('closed', () => {
      if (widget === panel) {
        resetExpansion()
        panel = null
        loaded = false
        action('stop')
      }
    })
    widget.webContents.ipc.on('listening:click', (_event, command: unknown, rowId: unknown) => {
      if (widget !== panel || !state) {
        return
      }
      if (command === 'toggle') {
        if (expanded || captured()) {
          collapse()
          return
        }
        expanded = true
        place()
        // Chromium reports capture of its own web contents, not all third-party streams.
        captureCheck = setInterval(() => {
          if (captured()) {
            collapse()
          }
        }, 250)
        render()
      }
      if (command === 'draft' || command === 'save' || command === 'dismiss') {
        if (
          state.stage === 'provisional' ||
          !expanded ||
          !state.latest ||
          typeof rowId !== 'string' ||
          rowId !== state.rowId
        ) {
          return
        }
        action(command, rowId)
        if (command === 'draft') {
          hide()
          revealOwner()
        } else if (command === 'dismiss') {
          collapse()
        }
      }
      if (command === 'evaluation' && !state.paused) {
        if (state.stage === 'delayed') {
          action('cancel')
        }
        if (state.stage === 'timeout' || state.stage === 'unavailable') {
          action('retry')
        }
      }
      if (command === 'pause') {
        action(state.paused ? 'resume' : 'pause')
      }
      if (command === 'stop') {
        action('stop')
        if (!terminal) {
          hide()
        }
      }
      if (command === 'return') {
        hide()
        revealOwner()
        action('return')
      }
    })
    void widget
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
      .then(() => {
        if (panel === widget) {
          loaded = true
          place()
          render()
        }
      })
      .catch(() => {
        if (panel === widget) {
          action('stop')
          hide()
        }
      })
  }
  function revealOwner(): void {
    automatic = false
    if (owner.isMinimized()) {
      owner.restore()
    } else if (!owner.isVisible()) {
      owner.show()
    }
    owner.focus()
  }
  // Cocoa can blur or hide a window before isMinimized changes. Keep the
  // event's decision through asynchronous page load, until the owner returns.
  function background(): void {
    if (state) {
      automatic = true
      show()
    }
  }
  function foreground(): void {
    automatic = false
    if (!state?.floating) {
      hide()
    }
  }
  screen.on('display-metrics-changed', place)
  screen.on('display-removed', place)
  owner.on('minimize', background)
  owner.on('hide', background)
  owner.on('blur', background)
  owner.on('restore', foreground)
  owner.on('show', foreground)
  owner.on('focus', foreground)
  function dispose(): void {
    state = null
    hide()
    screen.off('display-metrics-changed', place)
    screen.off('display-removed', place)
    owner.off('minimize', background)
    owner.off('hide', background)
    owner.off('blur', background)
    owner.off('restore', foreground)
    owner.off('show', foreground)
    owner.off('focus', foreground)
  }
  return {
    dispose,
    level(value: number, hearing: boolean): void {
      if (panel && loaded && state && !state.paused) {
        panel.webContents.send('listening:level', value, hearing)
      }
    },
    update(value: ListeningWidget | null): void {
      if (!value && terminal) {
        return
      }
      if (!value && state?.stoppedLabel && panel && loaded) {
        // Clear private content and controls immediately. Only a short,
        // localized terminal outcome survives the capture lease.
        const label = state.stoppedLabel
        state = null
        resetExpansion()
        place()
        panel.webContents.send('listening:finished', label)
        terminal = setTimeout(hide, 2000)
        return
      }
      if (value?.id !== state?.id) {
        hide()
        position = undefined
        automatic =
          !!value &&
          !owner.isDestroyed() &&
          (owner.isMinimized() || !owner.isVisible() || !owner.isFocused())
      }
      state = value
      if (!state || (!automatic && !state.floating)) {
        hide()
      } else {
        show()
      }
    }
  }
}
