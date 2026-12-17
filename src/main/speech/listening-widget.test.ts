import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { screen, type BrowserWindow } from 'electron'
import { createListeningWidget } from './listening-widget'

const windows = vi.hoisted(() => ({ created: vi.fn() }))
vi.mock('./listening-widget-preload.cjs?asset', () => ({ default: 'fixture.cjs' }))
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  const display = () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } })
  class Panel extends Emitter {
    webContents = Object.assign(new Emitter(), {
      ipc: new Emitter(),
      isBeingCaptured: vi.fn(() => false),
      send: vi.fn(),
      setWindowOpenHandler: vi.fn()
    })
    setContentProtection = vi.fn()
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    bounds = { x: 0, y: 0, width: 376, height: 110 }
    getBounds = () => this.bounds
    setBounds = vi.fn((bounds: Electron.Rectangle) => {
      this.bounds = bounds
    })
    isVisible = () => false
    showInactive = vi.fn()
    isDestroyed = () => false
    destroy = vi.fn()
    loadURL = async () => {}
    constructor() {
      super()
      windows.created(this)
    }
  }
  return {
    BrowserWindow: Panel,
    screen: Object.assign(new Emitter(), {
      getDisplayMatching: display,
      getDisplayNearestPoint: display
    })
  }
})
it('shows on minimize, hides the tip until expansion and keeps the drag position on restore', async () => {
  let minimized = false
  const owner = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    isVisible: () => true,
    isFocused: () => true,
    getBounds: () => ({}),
    restore: vi.fn(),
    focus: vi.fn(),
    webContents: { send: vi.fn(), isBeingCaptured: () => false }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The widget uses only the BrowserWindow methods stubbed above.
  const widget = createListeningWidget(owner as unknown as BrowserWindow)
  owner.emit('minimize')
  expect(windows.created).not.toHaveBeenCalled()
  widget.update({
    id: 'test',
    stage: 'delayed',
    controlLabel: 'Cancel',
    paused: false,
    source: 'Demo',
    unread: 1,
    latest: 'Private',
    rowId: 'row-1',
    dark: false
  })
  expect(windows.created).not.toHaveBeenCalled()
  owner.emit('minimize')
  await Promise.resolve()
  const panel = windows.created.mock.calls[0]![0]
  expect(panel.showInactive).toHaveBeenCalledOnce()
  panel.webContents.ipc.emit('listening:click', {}, 'evaluation')
  expect(owner.webContents.send).toHaveBeenCalledWith('listening:control', 'test', 'cancel')
  if (process.platform === 'darwin') {
    expect(panel.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    expect(panel.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(
      true,
      expect.objectContaining({ visibleOnFullScreen: true })
    )
  }
  minimized = true
  widget.level(0.8, true)
  expect(panel.webContents.send).toHaveBeenLastCalledWith('listening:level', 0.8, true)
  expect(panel.setBounds).toHaveBeenCalledOnce()
  expect(panel.webContents.send).toHaveBeenCalledWith(
    'listening:render',
    expect.objectContaining({ latest: '', expanded: false })
  )
  panel.webContents.ipc.emit('listening:click', {}, 'toggle')
  expect(panel.webContents.send).toHaveBeenLastCalledWith(
    'listening:render',
    expect.objectContaining({ latest: 'Private', expanded: true })
  )
  expect(owner.webContents.send).toHaveBeenCalledWith('listening:control', 'test', 'read')
  widget.update({
    id: 'test',
    source: 'Demo',
    paused: false,
    unread: 0,
    latest: 'Private',
    rowId: 'row-1',
    dark: true,
    stage: 'provisional',
    stageLabel: 'Previewing'
  })
  expect(panel.webContents.send).toHaveBeenLastCalledWith(
    'listening:render',
    expect.objectContaining({ latest: '', stageLabel: 'Previewing', dark: true })
  )
  panel.webContents.ipc.emit('listening:click', {}, 'save', 'row-1')
  expect(owner.webContents.send).not.toHaveBeenCalledWith(
    'listening:control',
    'test',
    'save',
    'row-1'
  )
  widget.update({
    id: 'test',
    source: 'Demo',
    paused: false,
    unread: 0,
    latest: 'Private',
    rowId: 'row-1',
    dark: false,
    stage: 'accepted'
  })
  panel.webContents.ipc.emit('listening:click', {}, 'save', 'row-1')
  expect(owner.webContents.send).toHaveBeenCalledWith('listening:control', 'test', 'save', 'row-1')
  panel.emit('blur')
  expect(panel.webContents.send).toHaveBeenLastCalledWith(
    'listening:render',
    expect.objectContaining({ latest: '', expanded: false })
  )
  panel.webContents.ipc.emit('listening:click', {}, 'draft', 'row-1')
  expect(owner.restore).not.toHaveBeenCalled()
  vi.useFakeTimers()
  panel.webContents.ipc.emit('listening:click', {}, 'toggle')
  panel.webContents.isBeingCaptured.mockReturnValue(true)
  vi.advanceTimersByTime(250)
  expect(panel.webContents.send).toHaveBeenLastCalledWith(
    'listening:render',
    expect.objectContaining({ latest: '', expanded: false })
  )
  vi.useRealTimers()
  panel.bounds = { ...panel.bounds, x: 82, y: 125 }
  panel.emit('moved')
  panel.webContents.ipc.emit('listening:click', {}, 'return')
  expect(owner.restore).toHaveBeenCalled()
  expect(panel.destroy).toHaveBeenCalled()
  owner.emit('minimize')
  await Promise.resolve()
  expect(windows.created.mock.calls[1]![0].setBounds).toHaveBeenCalledWith(
    expect.objectContaining({ x: 82, y: 125 })
  )
  widget.update(null)
  owner.emit('minimize')
  expect(windows.created).toHaveBeenCalledTimes(2)
  widget.dispose()
})

it('toggles Float while focused and handles hide, blur, restore and a late page load', async () => {
  windows.created.mockClear()
  const owner = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => true,
    isMinimized: () => false,
    getBounds: () => ({}),
    webContents: { send: vi.fn(), isBeingCaptured: () => false }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The test provides the owner methods used by the widget.
  const widget = createListeningWidget(owner as unknown as BrowserWindow)
  const state = { id: 'test', source: 'Room', unread: 0, latest: '', dark: false, paused: false }
  widget.update({ ...state, floating: true })
  await Promise.resolve()
  const manual = windows.created.mock.calls[0]![0]
  expect(manual.showInactive).toHaveBeenCalledOnce()
  expect(manual.setBounds).toHaveBeenCalledOnce()
  screen.emit('display-metrics-changed')
  expect(manual.setBounds).toHaveBeenCalledOnce()
  // A native drag has changed the actual bounds but has not emitted moved yet.
  manual.bounds = { ...manual.bounds, x: 320, y: 675 }
  widget.update({ ...state, floating: true, latest: 'New speech', elapsedMs: 3000 })
  widget.update({ ...state, floating: true, paused: true, dark: true })
  expect(manual.setBounds).toHaveBeenCalledOnce()
  expect(manual.webContents.send).toHaveBeenLastCalledWith(
    'listening:render',
    expect.objectContaining({ paused: true, latest: '' })
  )
  manual.emit('moved')
  manual.webContents.ipc.emit('listening:click', {}, 'toggle')
  expect(manual.bounds).toEqual({ x: 320, y: 536, width: 376, height: 264 })
  manual.emit('blur')
  expect(manual.setBounds).toHaveBeenCalledTimes(3)
  expect(manual.bounds.height).toBe(110)
  owner.emit('focus')
  expect(manual.destroy).not.toHaveBeenCalled()
  widget.update({ ...state, floating: false })
  expect(manual.destroy).toHaveBeenCalledOnce()
  owner.emit('hide')
  owner.emit('restore')
  await Promise.resolve()
  expect(windows.created.mock.calls[1]![0].showInactive).not.toHaveBeenCalled()
  owner.emit('blur')
  await Promise.resolve()
  const automatic = windows.created.mock.calls[2]![0]
  expect(automatic.showInactive).toHaveBeenCalledOnce()
  vi.useFakeTimers()
  widget.update({ ...state, stage: 'delayed', stoppedLabel: 'Canceled' })
  widget.update(null)
  widget.update(null)
  expect(automatic.webContents.send).toHaveBeenLastCalledWith('listening:finished', 'Canceled')
  expect(automatic.destroy).not.toHaveBeenCalled()
  vi.advanceTimersByTime(2000)
  vi.useRealTimers()
  owner.emit('focus')
  expect(automatic.destroy).toHaveBeenCalledOnce()
  widget.dispose()
  expect(owner.listenerCount('blur')).toBe(0)
  expect(screen.listenerCount('display-metrics-changed')).toBe(0)
  expect(screen.listenerCount('display-removed')).toBe(0)
})
