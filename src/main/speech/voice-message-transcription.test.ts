import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultVoiceSettings } from '../../shared/knotport-profiles/constants'
import { encodePcm16MonoWav16k } from '../../shared/speech/wav-encoder'
import { transcribeRecordedAudio } from './voice-message-transcription'

const MODEL_ID = 'whisper-tiny'
const speech = vi.hoisted(() => ({
  ready: true,
  text: ''
}))

vi.mock('./speech-runtime-service', () => ({
  ensureSpeechServiceFactories: async () => {},
  getSpeechModelManager: () => ({
    getModelStates: async () => [
      { id: MODEL_ID, status: speech.ready ? 'ready' : 'not-downloaded' }
    ]
  }),
  getSpeechSttService: () => ({
    startDictation: async (
      _model: string,
      emit: (event: { type: 'final'; text: string } | { type: 'stopped' }) => void
    ) => {
      emit({ type: 'final', text: speech.text })
      emit({ type: 'stopped' })
    },
    feedAudio: () => {},
    stopDictation: async () => {}
  })
}))

let dir: string
let helperPath: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'knotport-voice-message-test-'))
  helperPath = join(dir, 'helper')
  await writeFile(helperPath, '')
  await chmod(helperPath, 0o755)
})

afterEach(() => rm(dir, { recursive: true, force: true }))

function transcribe() {
  const wav = encodePcm16MonoWav16k([new Float32Array(1_600).fill(0.1)], 16_000)
  return transcribeRecordedAudio(
    {
      getSettings: () => ({
        uiLanguage: 'en',
        voice: { ...getDefaultVoiceSettings(), sttModel: MODEL_ID }
      })
    },
    { audioBase64: Buffer.from(wav).toString('base64') },
    {
      platform: 'darwin',
      helperPath,
      runProcess: async () => ({
        code: 0,
        signal: null,
        stderr: '',
        timedOut: false,
        stdout:
          '{"ok":false,"code":"dictation_disabled","message":"Siri and Dictation are disabled"}\n'
      })
    }
  )
}

it('reports that Dictation is off when Apple Speech is the only engine', async () => {
  speech.ready = false
  await expect(transcribe()).resolves.toMatchObject({ ok: false, code: 'dictation_disabled' })
})

it('uses the selected on-device model without needing Dictation', async () => {
  speech.ready = true
  speech.text = 'hello'
  await expect(transcribe()).resolves.toMatchObject({
    ok: true,
    text: 'hello',
    engine: 'whisper-local'
  })
})

it('keeps the on-device model’s own failure instead of Apple Speech setup steps', async () => {
  speech.ready = true
  speech.text = ''
  await expect(transcribe()).resolves.toMatchObject({ ok: false, code: 'no_speech' })
})
