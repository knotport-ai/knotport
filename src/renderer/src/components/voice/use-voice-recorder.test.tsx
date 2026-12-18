// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVoiceRecorder } from './use-voice-recorder'
import type * as VoiceRecorderFormat from './voice-recorder-format'
import type * as VoiceTranscription from './voice-transcription'
import { transcribeAudioBlob } from './voice-transcription'

vi.mock('./voice-transcription', async (importOriginal) => ({
  ...(await importOriginal<typeof VoiceTranscription>()),
  transcribeAudioBlob: vi.fn()
}))

vi.mock('./voice-recorder-format', async (importOriginal) => ({
  ...(await importOriginal<typeof VoiceRecorderFormat>()),
  createVoiceAnalyserMeter: () => null,
  startVoiceWaveformSampler: () => () => undefined,
  stopMediaRecorderForBlob: async () => new Blob(['audio'], { type: 'audio/webm' })
}))

const TCC_MESSAGE =
  'macOS blocked Knotport from asking for Speech Recognition access (SIGABRT). Install the latest Knotport, or choose a speech model in Settings → Voice.'

class FakeMediaRecorder {
  state: 'inactive' | 'recording' = 'inactive'
  mimeType = 'audio/webm'
  addEventListener(): void {}
  start(): void {
    this.state = 'recording'
  }
  stop(): void {
    this.state = 'inactive'
  }
}

const transcribe = vi.mocked(transcribeAudioBlob)
let tracks: { stop: ReturnType<typeof vi.fn> }[]
let getUserMedia: ReturnType<typeof vi.fn>

beforeEach(() => {
  tracks = []
  getUserMedia = vi.fn(async () => {
    const track = { stop: vi.fn() }
    tracks.push(track)
    return { getTracks: () => [track] }
  })
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  transcribe.mockReset()
})

describe('useVoiceRecorder after a failed transcription', () => {
  it('releases the microphone and keeps the full message', async () => {
    transcribe.mockResolvedValueOnce({ ok: false, code: 'permission_denied', message: TCC_MESSAGE })
    const { result } = renderHook(() => useVoiceRecorder())

    await act(() => result.current.start())
    expect(result.current.state.phase).toBe('recording')
    await act(() => result.current.finishForTranscription('auto'))

    expect(result.current.state).toMatchObject({
      phase: 'transcription-error',
      error: TCC_MESSAGE
    })
    expect(tracks[0]?.stop).toHaveBeenCalled()
  })

  it('records again instead of staying stuck on the failed attempt', async () => {
    transcribe.mockResolvedValueOnce({ ok: false, code: 'failed', message: 'Helper failed.' })
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    await act(() => result.current.finishForTranscription('auto'))

    let restarted = false
    await act(async () => {
      restarted = await result.current.start()
    })

    expect(restarted).toBe(true)
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(result.current.state).toMatchObject({ phase: 'recording', error: null })
  })

  it('retries the same recording and returns to idle once it transcribes', async () => {
    transcribe
      .mockResolvedValueOnce({ ok: false, code: 'failed', message: 'Helper failed.' })
      .mockResolvedValueOnce({ ok: true, text: 'hello', engine: 'macos-native' })
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    await act(() => result.current.finishForTranscription('auto'))

    let text: string | null = null
    await act(async () => {
      text = await result.current.finishForTranscription('auto')
    })

    expect(text).toBe('hello')
    expect(transcribe.mock.calls[1]?.[0]).toBe(transcribe.mock.calls[0]?.[0])
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(result.current.state.phase).toBe('idle')
  })
})
