// @vitest-environment happy-dom
import { renderHook, cleanup } from '@testing-library/react'
import { it, afterEach, vi, expect } from 'vitest'
import { useAudioCapture } from '../dictation/use-audio-capture'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('sends synthetic PCM only while active and releases a stream granted after stop', async () => {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() })
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const mediaDevices = { getUserMedia: vi.fn(async () => stream) }
  const port = {
    onmessage: (_event: { data: { type: string; samples: Float32Array } }) => {},
    close: vi.fn()
  }
  const feedAudio = vi.fn(async () => false)
  vi.stubGlobal('api', { speech: { feedAudio } })
  vi.stubGlobal('navigator', { mediaDevices })
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      audioWorklet = { addModule: vi.fn(async () => {}) }
      createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() })
      close = vi.fn()
    }
  )
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = port
      connect = vi.fn()
      disconnect = vi.fn()
    }
  )
  const { result } = renderHook(() => useAudioCapture())
  expect(mediaDevices.getUserMedia).not.toHaveBeenCalled()
  await result.current.start({ sessionId: 'listening-test', requirePreferredInput: true })
  const samples = Float32Array.from(
    { length: 320 },
    (_, i) => Math.sin((2 * Math.PI * i * 440) / 16000) * 0.25
  )
  const send = port.onmessage
  send({ data: { type: 'samples', samples } })
  expect(feedAudio).toHaveBeenCalledWith(samples, 16000, 'listening-test')
  result.current.stop()
  send({ data: { type: 'samples', samples } })
  expect(feedAudio).toHaveBeenCalledTimes(1)
  expect(track.stop).toHaveBeenCalledTimes(1)
  const delayed = result.current.start({ sessionId: 'listening-late' })
  result.current.stop()
  await delayed
  expect(track.stop).toHaveBeenCalledTimes(2)
})
