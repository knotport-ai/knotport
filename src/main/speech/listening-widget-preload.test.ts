import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('ticks at elapsed-second boundaries and stops on pause and finish', async () => {
  const script = await readFile(join(__dirname, 'listening-widget-preload.cjs'), 'utf8')
  const ipcRenderer = new EventEmitter()
  const status = { textContent: '' }
  const element = {
    toggleAttribute: vi.fn(),
    setAttribute: vi.fn(),
    style: { removeProperty: vi.fn() }
  }
  const document = {
    getElementById: (id: string) => (id === 'status' ? status : element),
    documentElement: { classList: { toggle: vi.fn() } },
    createElement: () => element,
    querySelector: () => ({ replaceChildren: vi.fn() })
  }
  vi.useFakeTimers()
  try {
    runInNewContext(script, {
      require: () => ({ ipcRenderer }),
      window: { addEventListener: vi.fn() },
      document,
      Date,
      setTimeout,
      clearTimeout
    })
    const state = { startedAt: Date.now(), elapsedMs: 750 }
    ipcRenderer.emit('listening:render', {}, state)
    expect(status.textContent).toBe('Listening · 00:00')
    vi.advanceTimersByTime(250)
    expect(status.textContent).toBe('Listening · 00:01')
    ipcRenderer.emit('listening:render', {}, { ...state, paused: true })
    expect(vi.getTimerCount()).toBe(0)
    ipcRenderer.emit('listening:render', {}, state)
    ipcRenderer.emit('listening:finished', {}, 'Finished')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
