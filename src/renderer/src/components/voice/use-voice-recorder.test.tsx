// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVoiceRecorder } from './use-voice-recorder'
import type * as VoiceRecorderFormat from './voice-recorder-format'
import type * as VoiceTranscription from './voice-transcription'
import { transcribeAudioBlob } from './voice-transcription'
import { MAX_CHAT_VOICE_DURATION_MS } from '../../../../shared/conversations/chat-attachments'

vi.mock('./voice-transcription', async (importOriginal) => ({
  ...(await importOriginal<typeof VoiceTranscription>()),
  transcribeAudioBlob: vi.fn()
}))

const closeAudio = vi.fn(async () => {})
vi.mock('./voice-recorder-format', async (importOriginal) => ({
  ...(await importOriginal<typeof VoiceRecorderFormat>()),
  createVoiceAnalyserMeter: () => ({ context: { close: closeAudio }, sampleLevel: () => 0.12 })
}))

const TCC_MESSAGE =
  'macOS blocked Knotport from asking for Speech Recognition access (SIGABRT). Install the latest Knotport, or use an on-device speech model.'

class FakeMediaRecorder extends EventTarget {
  state: 'inactive' | 'recording' = 'inactive'
  mimeType = 'audio/webm'
  start(): void {
    this.state = 'recording'
  }
  stop(): void {
    this.state = 'inactive'
    queueMicrotask(() => {
      this.dispatchEvent(
        Object.assign(new Event('dataavailable'), {
          data: new Blob(['audio'], { type: this.mimeType })
        })
      )
      this.dispatchEvent(new Event('stop'))
    })
  }
}

const transcribe = vi.mocked(transcribeAudioBlob)
let tracks: { stop: ReturnType<typeof vi.fn> }[]
let getUserMedia: ReturnType<typeof vi.fn>

beforeEach(() => {
  closeAudio.mockClear()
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
  vi.useRealTimers()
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

  it('says that Dictation is off, and forgets it once the retry succeeds', async () => {
    transcribe
      .mockResolvedValueOnce({
        ok: false,
        code: 'dictation_disabled',
        message: 'Siri and Dictation are disabled'
      })
      .mockResolvedValueOnce({ ok: true, text: 'hello', engine: 'whisper-local' })
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    await act(() => result.current.finishForTranscription('auto'))
    expect(result.current.state).toMatchObject({
      phase: 'transcription-error',
      failure: 'dictation_disabled'
    })
    await act(() => result.current.finishForTranscription('auto'))
    expect(result.current.state.phase).toBe('idle')
    expect(result.current.state.failure).toBeUndefined()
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

describe('recording lifecycle', () => {
  it('discards immediately and stops its stream, analyser and timers', async () => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']
    })
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    expect(result.current.readLevel()).toBe(0.12)

    act(() => result.current.cancel())
    expect(result.current.state.phase).toBe('idle')
    expect(result.current.readLevel()).toBeNull()
    expect(tracks[0]?.stop).toHaveBeenCalledTimes(1)
    expect(closeAudio).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops and releases capture before asking for a transcript', async () => {
    transcribe.mockImplementationOnce(async () => {
      expect(tracks[0]?.stop).toHaveBeenCalledTimes(1)
      expect(closeAudio).toHaveBeenCalledTimes(1)
      return { ok: true, text: 'Recorded text', engine: 'macos-native' }
    })
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    await act(async () =>
      expect(await result.current.finishForTranscription('en-US')).toBe('Recorded text')
    )
    expect(transcribe).toHaveBeenCalledWith(expect.any(Blob), 'en-US')
    expect(result.current.state.phase).toBe('idle')
  })

  it('sends one voice attachment while releasing capture before encoding', async () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0)
    const { result } = renderHook(() => useVoiceRecorder())
    try {
      await act(() => result.current.start())
      time.mockReturnValue(720)
      await act(async () => {
        const first = result.current.finishForVoiceMessage()
        expect(tracks[0]?.stop).toHaveBeenCalledTimes(1)
        expect(closeAudio).toHaveBeenCalledTimes(1)
        expect(await result.current.finishForVoiceMessage()).toBeNull()
        expect(await first).toMatchObject({
          kind: 'voice',
          durationMs: 720,
          mimeType: 'audio/webm',
          dataUrl: 'data:audio/webm;base64,YXVkaW8='
        })
      })
      expect(result.current.state.phase).toBe('idle')
    } finally {
      time.mockRestore()
    }
  })

  it('retains the stopped recording for review at the duration limit', async () => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']
    })
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    await act(() => vi.advanceTimersByTimeAsync(MAX_CHAT_VOICE_DURATION_MS))
    expect(result.current.state).toMatchObject({
      phase: 'review',
      durationMs: MAX_CHAT_VOICE_DURATION_MS
    })
    expect(tracks[0]?.stop).toHaveBeenCalledTimes(1)
    expect(closeAudio).toHaveBeenCalledTimes(1)
    transcribe.mockResolvedValueOnce({ ok: true, text: 'Reviewed text', engine: 'macos-native' })
    await act(async () =>
      expect(await result.current.finishForTranscription()).toBe('Reviewed text')
    )
  })

  it('releases a permission grant that arrives after switching chats', async () => {
    const track = { stop: vi.fn() }
    let grant = (_stream: { getTracks: () => (typeof track)[] }) => {}
    getUserMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve
      })
    )
    const { result, rerender } = renderHook(({ scopeKey }) => useVoiceRecorder({ scopeKey }), {
      initialProps: { scopeKey: 'first-chat' }
    })
    const starting = result.current.start()
    rerender({ scopeKey: 'second-chat' })
    grant({ getTracks: () => [track] })
    expect(await starting).toBe(false)
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(result.current.state.phase).toBe('idle')
  })

  it('reports denied microphone access', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'))
    const { result } = renderHook(() => useVoiceRecorder())
    await act(() => result.current.start())
    expect(result.current.state).toMatchObject({
      phase: 'error',
      failure: 'microphone_permission_denied',
      error: expect.stringContaining('allowed to use your microphone')
    })
  })
})
