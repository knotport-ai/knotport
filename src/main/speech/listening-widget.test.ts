import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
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
    getBounds = () => ({ x: 82, y: 125 })
    setBounds = vi.fn()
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
    screen: { getDisplayMatching: display, getDisplayNearestPoint: display }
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
    webContents: { send: vi.fn() }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The test provides the owner methods used by the widget.
  const widget = createListeningWidget(owner as unknown as BrowserWindow)
  const state = { id: 'test', source: 'Room', unread: 0, latest: '', dark: false, paused: false }
  widget.update({ ...state, floating: true })
  await Promise.resolve()
  const manual = windows.created.mock.calls[0]![0]
  expect(manual.showInactive).toHaveBeenCalledOnce()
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
  owner.emit('focus')
  expect(automatic.destroy).toHaveBeenCalledOnce()
  widget.dispose()
  expect(owner.listenerCount('blur')).toBe(0)
})
