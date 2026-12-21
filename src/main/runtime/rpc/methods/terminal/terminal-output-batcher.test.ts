import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTerminalOutputBatcher } from './terminal-output-batcher'

describe('mobile relay terminal output', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('folds only the middle of a relay window and delivers direct output without relay delay', () => {
    const sendRelay = vi.fn()
    const sendDirect = vi.fn()
    const relay = createTerminalOutputBatcher(sendRelay, 'focused', true)
    const direct = createTerminalOutputBatcher(sendDirect, 'focused')
    const head = 'é'.repeat(1024)
    const middle = 'm'.repeat(8 * 1024)
    const tail = '🐚'.repeat(2048)
    for (const [index, output] of [head, middle, tail].entries()) {
      const meta = { seq: index + 100, rawLength: output.length }
      relay.push(output, meta)
      direct.push(output, meta)
    }
    vi.advanceTimersByTime(5)
    expect(sendDirect.mock.calls.map(([data]) => data).join('')).toBe(head + middle + tail)
    vi.advanceTimersByTime(244)
    expect(sendRelay).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(sendRelay).toHaveBeenCalledOnce()
    const [output, meta] = sendRelay.mock.calls[0]!
    expect(output.startsWith(head)).toBe(true)
    expect(output.endsWith(tail)).toBe(true)
    expect(output).toContain('[... 8 KB omitted on Relay — switch to LAN or download full log ...]')
    expect(output).not.toContain(middle)
    expect(meta).toMatchObject({
      seq: 102,
      rawLength: (head + middle + tail).length,
      transformed: true
    })
  })

  it('coalesces under-budget output and drops the pending window on disposal', () => {
    const send = vi.fn()
    const relay = createTerminalOutputBatcher(send, 'background', true)
    relay.push('a', { seq: 1 })
    vi.advanceTimersByTime(200)
    relay.push('b', { seq: 2 })
    relay.setCadence('focused')
    vi.advanceTimersByTime(50)
    expect(send).toHaveBeenCalledExactlyOnceWith('ab', expect.objectContaining({ seq: 2 }))
    relay.push('unsubscribed')
    relay.dispose()
    vi.advanceTimersByTime(250)
    expect(send).toHaveBeenCalledOnce()
  })
})
