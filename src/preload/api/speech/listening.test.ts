import { expect, it, vi } from 'vitest'
import { speechApi } from './speech-bridge'
import { ipcRenderer } from 'electron'
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return { ipcRenderer: Object.assign(new EventEmitter(), { invoke: vi.fn() }) }
})
it.skipIf(process.platform !== 'darwin')(
  'only forwards speech payloads and detaches on unsubscribe',
  async () => {
    const bridge = speechApi.listening!
    const receive = vi.fn()
    const off = bridge.onSpeech(receive)
    ipcRenderer.emit('listening:speech', {}, 'run', { kind: 'live' })
    off()
    ipcRenderer.emit('listening:speech', {}, 'run', { kind: 'live' })
    expect(receive).toHaveBeenCalledExactlyOnceWith('run', { kind: 'live' })
    await bridge.models('owner-bot')
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('listening:models', 'owner-bot')
    await bridge.transcript('chat', 'read')
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('listening:transcript', 'chat', 'read')
    await bridge.control('chat', 'stop', 'run')
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('listening:command', 'chat', 'stop', 'run')
  }
)
