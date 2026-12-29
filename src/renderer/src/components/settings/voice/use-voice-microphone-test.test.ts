// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultVoiceSettings } from '../../../../../shared/knotport-profiles/constants'
import type { SpeechModelManifest } from '../../../../../shared/speech/speech-types'
import { useVoiceMicrophoneTest } from './use-voice-microphone-test'

// Stable, as the real capture's callbacks are: a new stop each render would end the test each render.
const capture = vi.hoisted(() => ({
  start: async ({ onFrame }: { onFrame: (samples: Float32Array) => void }) => {
    onFrame(new Float32Array([0.25, -0.25, 0.5]))
    return { fellBackToDefaultMicrophone: false }
  },
  stop: () => {}
}))

vi.mock('@/components/dictation/use-audio-capture', () => ({ useAudioCapture: () => capture }))

/** The playback element the test makes, driven by hand. */
class FakeAudio {
  static made: FakeAudio[] = []
  src: string
  duration = 1
  currentTime = 0
  error: { code: number; message: string } | null = null
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  ontimeupdate: (() => void) | null = null
  onended: ((event: Event) => void) | null = null
  refuse: (reason: unknown) => void = () => {}
  play = vi.fn(
    () =>
      new Promise<void>((_resolve, reject) => {
        this.refuse = reject
      })
  )
  pause = vi.fn(() =>
    this.refuse(
      new DOMException('The play() request was interrupted by a call to pause().', 'AbortError')
    )
  )
  constructor(src: string) {
    this.src = src
    FakeAudio.made.push(this)
  }
}

const model: SpeechModelManifest = {
  id: 'whisper-tiny',
  label: 'Whisper Tiny',
  type: 'whisper',
  provider: 'local',
  language: 'multilingual',
  languages: ['en'],
  sampleRate: 16_000,
  streaming: false
}

async function record(
  readyModel?: SpeechModelManifest
): Promise<{ result: { current: ReturnType<typeof useVoiceMicrophoneTest> }; audio: FakeAudio }> {
  const { result } = renderHook(() => useVoiceMicrophoneTest(getDefaultVoiceSettings(), readyModel))
  await act(() => result.current.start())
  act(() => result.current.stopRecording())
  return { result, audio: FakeAudio.made.at(-1)! }
}

function failures(logged: ReturnType<typeof vi.spyOn>): unknown[][] {
  return logged.mock.calls.filter(([message]) => String(message).startsWith('[voice]'))
}

beforeEach(() => {
  FakeAudio.made = []
  vi.stubGlobal('Audio', FakeAudio)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fixture-recording')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the microphone test', () => {
  it('logs once why the recording would not play back, and finishes', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result, audio } = await record()
    const reason = new DOMException('No output device', 'NotSupportedError')

    act(() => audio.onloadedmetadata?.())
    await act(async () => audio.refuse(reason))

    await waitFor(() => expect(result.current.phase.kind).toBe('done'))
    expect(failures(logged)).toEqual([['[voice] microphone test playback failed', reason]])
  })

  it('logs once a recording that could not be read for playback', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result, audio } = await record()
    audio.error = { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' }

    act(() => audio.onerror?.())

    expect(result.current.phase.kind).toBe('done')
    expect(failures(logged)).toEqual([['[voice] microphone test playback failed', audio.error]])
  })

  it('logs one try at playing back once, though its media errs and its play() is refused', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result, audio } = await record()
    audio.error = { code: 3, message: 'PIPELINE_ERROR_DECODE' }

    act(() => audio.onloadedmetadata?.())
    act(() => audio.onerror?.())
    await act(async () => audio.refuse(new DOMException('Decode failed', 'NotSupportedError')))
    expect(result.current.phase.kind).toBe('done')
    expect(failures(logged)).toEqual([['[voice] microphone test playback failed', audio.error]])

    // Playing it again is a try of its own.
    const again = new DOMException('No output device', 'NotSupportedError')
    act(() => result.current.play())
    await act(async () => audio.refuse(again))
    expect(failures(logged)).toHaveLength(2)
    expect(failures(logged)[1]).toEqual(['[voice] microphone test playback failed', again])
  })

  it('logs nothing when Skip stops the playback', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result, audio } = await record()

    act(() => audio.onloadedmetadata?.())
    await act(async () => result.current.skipPlayback())
    await act(async () => {})

    expect(audio.pause).toHaveBeenCalled()
    expect(result.current.phase.kind).toBe('done')
    expect(failures(logged)).toEqual([])
  })

  it('logs once why the model could not say what it heard, without what was recorded', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reason = new Error('speech host stopped')
    vi.stubGlobal('api', {
      speech: {
        onFinalTranscript: () => () => {},
        onError: () => () => {},
        startDictation: () => Promise.reject(reason),
        cancelDictation: () => Promise.resolve()
      }
    })
    const { result } = await record(model)

    await waitFor(() => expect(result.current.heard).toEqual({ kind: 'failed' }))
    expect(failures(logged)).toEqual([['[voice] microphone test transcription failed', reason]])
    expect(logged.mock.calls.flat().some((value) => value instanceof Float32Array)).toBe(false)
  })
})
