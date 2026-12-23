// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultVoiceSettings } from '../../../../../../shared/knotport-profiles/constants'
import type { VoiceRecorderPhase, VoiceRecorderState } from '../../../voice/voice-recorder-state'
import { NativeChatDictationButton } from '../controls/NativeChatDictationButton'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import type { VoiceMessageDelivery } from '../../../voice/prepare-voice-message'
import type { NativeChatStructuredComposerTransport } from '../submit/native-chat-structured-composer-transport'
import { useNativeChatZeroConfigVoice } from './use-native-chat-zero-config-voice'

const TCC_MESSAGE =
  'macOS blocked Knotport from asking for Speech Recognition access (SIGABRT). Install the latest Knotport, or use an on-device speech model.'

const recorder = vi.hoisted(() => {
  const state: VoiceRecorderState = {
    phase: 'idle',
    durationMs: 0,
    waveformSamples: [],
    error: null
  }
  return {
    state,
    readLevel: () => null,
    start: vi.fn(async () => true),
    cancel: vi.fn(),
    finishForVoiceMessage: vi.fn<(_delivery?: VoiceMessageDelivery) => Promise<null>>(
      async () => null
    ),
    finishForTranscription: vi.fn<() => Promise<string | null>>(async () => null)
  }
})

vi.mock('../../../voice/use-voice-recorder', () => ({ useVoiceRecorder: () => recorder }))

function setPhase(
  phase: VoiceRecorderPhase,
  error: string | null = null,
  failure?: VoiceRecorderState['failure']
): void {
  recorder.state = { phase, durationMs: 1_200, waveformSamples: [0.2, 0.4], error, failure }
}

function Composer() {
  const ref = useRef<NativeChatComposerInput>(null)
  const voice = useNativeChatZeroConfigVoice(false, ref, {
    draft: '',
    setDraft: vi.fn(),
    setCaret: vi.fn()
  })
  return (
    <TooltipProvider>
      {voice.voiceRecordingRail}
      <NativeChatDictationButton
        disabled={voice.dictationDisabled}
        isDictating={voice.isDictating}
        isHoldMode={voice.isDictationHoldMode}
        onToggle={voice.onDictationToggle}
        onHoldStart={voice.onDictationHoldStart}
        onHoldEnd={voice.onDictationHoldEnd}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.stubGlobal('api', {
    platform: { get: () => ({ platform: 'darwin' }) },
    voiceTranscribeAudio: vi.fn()
  })
  // No configured speech model, so the composer uses the zero-config recorder.
  const settings = useAppStore.getState().settings
  if (settings) {
    useAppStore.setState({ settings: { ...settings, voice: getDefaultVoiceSettings() } })
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setPhase('idle')
  vi.unstubAllGlobals()
})

describe('zero-config voice in the Native Chat composer', () => {
  it('shows Stop only while recording, and Stop transcribes', () => {
    setPhase('recording')
    render(<Composer />)
    const pill = screen.getByRole('region', { name: 'Voice recording' })
    const toText = within(pill).getByRole('button', { name: 'Stop and transcribe' })
    expect(toText.textContent).toBe('Aa')
    expect(within(pill).queryByRole('button', { name: /voice language/i })).toBeNull()
    fireEvent.click(toText)
    expect(recorder.finishForTranscription).toHaveBeenCalledTimes(1)
    expect(recorder.start).not.toHaveBeenCalled()
  })

  it('disables the mic while the recording is transcribed', () => {
    setPhase('transcribing')
    render(<Composer />)
    expect(screen.queryByRole('button', { name: 'Stop dictation' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Start dictation' })).toHaveProperty('disabled', true)
  })

  it('returns the mic to idle after the Speech Recognition helper fails', () => {
    setPhase('transcription-error', TCC_MESSAGE)
    render(<Composer />)

    expect(screen.queryByRole('button', { name: 'Stop dictation' })).toBeNull()
    const mic = screen.getByRole('button', { name: 'Start dictation' })
    expect(mic).toHaveProperty('disabled', false)
    fireEvent.click(mic)
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(recorder.finishForTranscription).not.toHaveBeenCalled()
  })

  it('shows the whole failure message, and Retry retries the same recording', () => {
    setPhase('transcription-error', TCC_MESSAGE)
    render(<Composer />)

    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe(TCC_MESSAGE)
    expect(alert.className).not.toMatch(/\btruncate\b/)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(recorder.finishForTranscription).toHaveBeenCalledTimes(1)
    expect(recorder.start).not.toHaveBeenCalled()
  })

  it('guides past disabled Dictation and still retries the same recording', async () => {
    const openSettings = vi.fn(async () => {})
    vi.stubGlobal('api', {
      ...window.api,
      developerPermissions: { openSettings },
      speech: { getCatalog: async () => [], getModelStates: async () => [] }
    })
    setPhase('transcription-error', 'Siri and Dictation are disabled', 'dictation_disabled')
    render(<Composer />)

    expect(screen.getByRole('alert').textContent).toBe('Dictation is off')
    expect(screen.queryByText('Siri and Dictation are disabled')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enable Dictation' }))
    expect(openSettings).toHaveBeenCalledWith({ id: 'dictation' })
    expect(await screen.findByRole('button', { name: 'Voice Settings' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(recorder.finishForTranscription).toHaveBeenCalledTimes(1)
  })

  it('opens the microphone settings when recording was not allowed', () => {
    const openSettings = vi.fn(async () => {})
    vi.stubGlobal('api', { ...window.api, developerPermissions: { openSettings } })
    setPhase('error', 'Microphone access required.', 'microphone_permission_denied')
    render(<Composer />)

    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(openSettings).toHaveBeenCalledWith({ id: 'microphone' })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(recorder.start).toHaveBeenCalledTimes(1)
  })

  it('draws the rail without an outer border', () => {
    setPhase('transcription-error', TCC_MESSAGE)
    const { container } = render(<Composer />)
    const rail = container.querySelector('[data-voice-recording-rail]')
    expect(rail?.className.split(/\s+/)).not.toContain('border')
  })

  it('starts a new recording from the mic after a microphone error', () => {
    setPhase('error', 'Microphone access was denied.')
    render(<Composer />)
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    expect(recorder.start).toHaveBeenCalledTimes(1)
  })
})

it('sends audio and its transcript to the structured transport without clearing the draft', async () => {
  const clip = {
    kind: 'voice' as const,
    id: 'recorded-clip',
    dataUrl: 'data:audio/webm;base64,YXVkaW8=',
    mimeType: 'audio/webm',
    durationMs: 1200,
    waveform: [0.2, 0.4],
    transcript: 'Review the release.'
  }
  const send = vi.fn<NativeChatStructuredComposerTransport['send']>((_text, _images, request) => {
    request?.onSettled?.('recorded')
    return true
  })
  const transport: NativeChatStructuredComposerTransport = {
    send,
    capturePresentation: () => () => true,
    dispatchCommand: vi.fn(),
    optionsSurface: {
      setOption: vi.fn(),
      getSnapshot: () => [],
      subscribe: () => () => {},
      invokeAction: vi.fn()
    },
    optionSnapshot: [],
    onError: vi.fn(),
    sessionId: 'recorded-chat',
    runtime: 'local',
    runtimeEnvironmentId: null
  }
  const setDraft = vi.fn()
  setPhase('recording')
  recorder.finishForVoiceMessage.mockImplementationOnce(async (delivery) => {
    await delivery?.send(clip)
    return null
  })
  function Probe() {
    const ref = useRef<NativeChatComposerInput>(null)
    const voice = useNativeChatZeroConfigVoice(
      false,
      ref,
      { draft: 'Quick note.', setDraft, setCaret: vi.fn() },
      { transport }
    )
    return voice.voiceRecordingRail
  }
  render(<Probe />)
  fireEvent.click(screen.getByRole('button', { name: 'Send voice message' }))
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      'Voice message transcript:\nReview the release.',
      [],
      expect.objectContaining({ voice: clip, callerKeepsText: true })
    )
  )
  expect(recorder.finishForTranscription).not.toHaveBeenCalled()
  expect(setDraft).not.toHaveBeenCalled()
})
