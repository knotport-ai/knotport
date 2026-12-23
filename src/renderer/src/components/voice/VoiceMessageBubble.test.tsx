// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { SpeechModelManifest, SpeechModelState } from '../../../../shared/speech/speech-types'
import type { VoiceTranscribeAudioResult } from '../../../../shared/speech/voice-transcription-types'
import { pickOfferedSpeechModel } from './use-offered-speech-model'
import { VoiceMessageBubble } from './VoiceMessageBubble'

const whisper: SpeechModelManifest = {
  id: 'whisper-tiny',
  label: 'Whisper Tiny',
  type: 'whisper',
  provider: 'local',
  language: 'multilingual',
  languages: ['en', 'zh'],
  sizeBytes: 44_000_000,
  sampleRate: 16_000,
  streaming: false
}
const DICTATION_OFF: VoiceTranscribeAudioResult = {
  ok: false,
  code: 'failed',
  message: 'Siri and Dictation are disabled'
}
const HELLO: VoiceTranscribeAudioResult = { ok: true, text: 'hello', engine: 'whisper-local' }

const transcribe = vi.fn<() => Promise<VoiceTranscribeAudioResult>>()
const openSettings = vi.fn(async (_args: { id: string }) => {})
const saveSettings = vi.fn(async (updates: Partial<GlobalSettings>) => ({
  ...getDefaultSettings('/test'),
  ...updates
}))
const getModelStates = vi.fn<() => Promise<SpeechModelState[]>>()
const downloadModel = vi.fn(async (_id: string) => {})
const cancelDownload = vi.fn(async (_id: string) => {})

beforeEach(() => {
  transcribe.mockResolvedValue(DICTATION_OFF)
  getModelStates.mockResolvedValue([{ id: whisper.id, status: 'ready' }])
  vi.stubGlobal('api', {
    platform: { get: () => ({ platform: 'darwin' }) },
    settings: { set: saveSettings },
    developerPermissions: { openSettings },
    voiceTranscribeAudio: transcribe,
    speech: {
      getCatalog: async () => [whisper],
      getModelStates,
      downloadModel,
      cancelDownload,
      onDownloadProgress: () => () => {}
    }
  })
  useAppStore.setState({ settings: getDefaultSettings('/test') })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState())
})

let nextMessage = 0

/** Every message has its own id, as transcripts are cached for the session. */
function transcribeMessage(): void {
  nextMessage += 1
  render(
    <VoiceMessageBubble
      messageId={`message-${nextMessage}`}
      voice={{
        id: 'voice-1',
        kind: 'voice',
        mimeType: 'audio/wav',
        dataUrl: 'data:audio/wav;base64,AAAA',
        durationMs: 1_200,
        waveform: [0.2, 0.4],
        transcript: null
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }))
}

const button = (name: string) => screen.findByRole('button', { name })

describe('a voice message that Apple Speech refuses', () => {
  it('says that Dictation is off and opens its settings', async () => {
    transcribeMessage()
    fireEvent.click(await button('Enable Dictation'))
    expect(openSettings).toHaveBeenCalledWith({ id: 'dictation' })
    expect(screen.getByRole('status').textContent).toBe('Dictation is off')
    expect(screen.queryByText('Siri and Dictation are disabled')).toBeNull()
  })

  it('transcribes on Retry once Dictation is on', async () => {
    transcribeMessage()
    const retry = await button('Retry')
    transcribe.mockResolvedValue(HELLO)
    fireEvent.click(retry)
    expect(await screen.findByText('hello')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Enable Dictation' })).toBeNull()
  })

  it('switches to an installed model and transcribes with one click', async () => {
    transcribeMessage()
    const use = await button('Use Whisper')
    transcribe.mockResolvedValue(HELLO)
    fireEvent.click(use)
    expect(await screen.findByText('hello')).toBeTruthy()
    expect(saveSettings.mock.calls[0]?.[0].voice?.sttModel).toBe('whisper-tiny')
    expect(downloadModel).not.toHaveBeenCalled()
  })

  it('downloads a model first when none is installed', async () => {
    getModelStates.mockResolvedValue([{ id: whisper.id, status: 'not-downloaded' }])
    downloadModel.mockImplementation(async () => {
      getModelStates.mockResolvedValue([{ id: whisper.id, status: 'ready' }])
    })
    transcribeMessage()
    const download = await button('Whisper · 44 MB')
    transcribe.mockResolvedValue(HELLO)
    fireEvent.click(download)
    expect(await screen.findByText('hello')).toBeTruthy()
    expect(downloadModel).toHaveBeenCalledWith('whisper-tiny')
    expect(saveSettings).toHaveBeenCalledTimes(1)
  })

  it('leaves the engine alone when its download is cancelled', async () => {
    getModelStates.mockResolvedValue([{ id: whisper.id, status: 'not-downloaded' }])
    const pending = Promise.withResolvers<void>()
    downloadModel.mockReturnValue(pending.promise)
    cancelDownload.mockImplementation(async () => pending.resolve())
    transcribeMessage()
    fireEvent.click(await button('Whisper · 44 MB'))
    fireEvent.click(await button('Cancel · 0%'))
    expect(await button('Whisper · 44 MB')).toBeTruthy()
    expect(cancelDownload).toHaveBeenCalledWith('whisper-tiny')
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('opens Voice settings when no model can run here', async () => {
    getModelStates.mockRejectedValue(new Error('unavailable'))
    transcribeMessage()
    fireEvent.click(await button('Voice Settings'))
    expect(useAppStore.getState()).toMatchObject({
      activeView: 'settings',
      settingsNavigationTarget: { pane: 'voice' }
    })
  })

  it('opens the Speech Recognition list when Knotport is not allowed', async () => {
    transcribe.mockResolvedValue({ ok: false, code: 'permission_denied', message: 'Allow it.' })
    transcribeMessage()
    fireEvent.click(await button('Open Settings'))
    expect(openSettings).toHaveBeenCalledWith({ id: 'speech-recognition' })
  })

  it('offers only another try for other failures', async () => {
    transcribe.mockResolvedValue({ ok: false, code: 'failed', message: 'The disk is full.' })
    transcribeMessage()
    expect((await screen.findByText('Could not transcribe')).title).toBe('The disk is full.')
    const failure = document.querySelector('[data-voice-failure="generic"]')
    expect([...(failure?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Retry'
    ])
  })

  it('hides System Settings in a browser, which may be on another computer', async () => {
    vi.stubGlobal('__KNOTPORT_WEB_CLIENT__', true)
    transcribeMessage()
    expect(await button('Retry')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Voice Settings')).not.toBeNull())
    expect(screen.queryByRole('button', { name: 'Enable Dictation' })).toBeNull()
  })
})

describe('pickOfferedSpeechModel', () => {
  const chinese = { ...whisper, id: 'chinese', languages: ['zh'], suggestedFor: ['zh'] }

  it('prefers an installed model that knows the language', () => {
    const states: SpeechModelState[] = [{ id: whisper.id, status: 'ready' }]
    expect(pickOfferedSpeechModel([chinese, whisper], states, 'zh')?.id).toBe(whisper.id)
  })

  it('never offers an installed model that cannot hear the language', () => {
    const states: SpeechModelState[] = [{ id: chinese.id, status: 'ready' }]
    expect(pickOfferedSpeechModel([chinese, whisper], states, 'en')?.id).toBe(whisper.id)
    expect(pickOfferedSpeechModel([chinese], states, 'en')).toBeNull()
  })
})
