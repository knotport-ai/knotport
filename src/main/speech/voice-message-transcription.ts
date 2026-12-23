// Unified recorded-audio transcription router: optional configured cloud/local STT, zero-config macOS Speech default.
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import {
  classifyVoiceFailure,
  voiceFailureNeedsSetup
} from '../../shared/speech/voice-transcription-failure'
import { decodePcm16WavToFloat32 } from '../../shared/speech/wav-encoder'
import type {
  VoiceCapabilities,
  VoiceTranscribeAudioInput,
  VoiceTranscribeAudioResult
} from '../../shared/speech/voice-transcription-types'
import { getCatalogModel } from './model-catalog'
import {
  hasCloudSpeechCredentials,
  resolveCloudTranscriptionTarget
} from './cloud-transcription-target'
import { OpenAiTranscriptionSession } from './openai-transcription-client'
import {
  buildMacosAutoLocaleArg,
  normalizeMacosSpeechLocale,
  transcribeWithMacosNativeSpeech,
  type MacosNativeSpeechOptions
} from './macos-native-speech'
import {
  ensureSpeechServiceFactories,
  getSpeechModelManager,
  getSpeechSttService
} from './speech-runtime-service'

type VoiceSettingsStore = {
  getSettings(): Pick<GlobalSettings, 'voice' | 'uiLanguage'>
}

const MAX_BASE64_CHARS = 22 * 1024 * 1024

function resolveTranscriptionLocale(
  settings: Pick<GlobalSettings, 'voice' | 'uiLanguage'>,
  inputLocale: string | undefined
): { explicitLocale: string | undefined; macosLocaleArg: string } {
  const trimmedInput = inputLocale?.trim()
  const inputIsAuto = trimmedInput?.toLowerCase() === 'auto'
  const inputExplicit =
    trimmedInput && !inputIsAuto ? normalizeMacosSpeechLocale(trimmedInput) : undefined
  const voiceLang = settings.voice?.dictationLanguage?.trim()
  const settingsExplicit =
    !inputIsAuto && voiceLang && voiceLang.toLowerCase() !== 'auto'
      ? normalizeMacosSpeechLocale(voiceLang)
      : undefined
  const explicitLocale = inputExplicit ?? settingsExplicit
  if (explicitLocale) {
    return { explicitLocale, macosLocaleArg: explicitLocale }
  }
  const uiLang =
    settings.uiLanguage && !settings.uiLanguage.startsWith('plugin:')
      ? settings.uiLanguage
      : undefined
  return {
    explicitLocale: undefined,
    macosLocaleArg: buildMacosAutoLocaleArg([uiLang])
  }
}

async function resolveConfiguredSttKind(
  store: VoiceSettingsStore
): Promise<'cloud' | 'whisper-local' | null> {
  const voice = store.getSettings().voice
  const modelId = voice?.sttModel?.trim()
  if (!modelId) {
    return null
  }
  const manifest = getCatalogModel(modelId)
  if (!manifest) {
    return null
  }
  if (manifest.provider === 'openai' || manifest.provider === 'openai-compatible') {
    try {
      return (await hasCloudSpeechCredentials(manifest.provider)) ? 'cloud' : null
    } catch {
      return null
    }
  }
  try {
    await ensureSpeechServiceFactories()
    const states = await getSpeechModelManager(store).getModelStates()
    const ready = states.some((s) => s.id === modelId && s.status === 'ready')
    return ready ? 'whisper-local' : null
  } catch {
    return null
  }
}

export async function getVoiceCapabilities(
  store: VoiceSettingsStore,
  options?: { platform?: NodeJS.Platform }
): Promise<VoiceCapabilities> {
  const platform = options?.platform ?? process.platform
  const nativeSpeechSupported = platform === 'darwin'
  const configuredKind = await resolveConfiguredSttKind(store)
  const configuredSttReady = configuredKind !== null
  const defaultEngine = configuredKind ?? (nativeSpeechSupported ? 'macos-native' : 'none')
  return {
    platform,
    nativeSpeechSupported,
    configuredSttReady,
    zeroConfigAvailable: nativeSpeechSupported || configuredSttReady,
    defaultEngine
  }
}

async function transcribeWithConfiguredCloud(
  modelId: string,
  wavBytes: Uint8Array,
  language: string | undefined
): Promise<VoiceTranscribeAudioResult | null> {
  const decoded = decodePcm16WavToFloat32(wavBytes)
  if (!decoded || decoded.samples.length === 0) {
    return null
  }
  const shortLang =
    language && language !== 'auto' ? language.split('-')[0]?.toLowerCase() : undefined
  const session = new OpenAiTranscriptionSession(
    () => resolveCloudTranscriptionTarget(modelId),
    shortLang
  )
  session.feedAudio(decoded.samples, decoded.sampleRate)
  const text = (await session.finish()).trim()
  if (!text) {
    return {
      ok: false,
      code: 'no_speech',
      message: 'No recognizable speech was found in this recording.'
    }
  }
  return { ok: true, text, engine: 'cloud' }
}

async function transcribeWithConfiguredLocalWhisper(
  store: VoiceSettingsStore,
  modelId: string,
  wavBytes: Uint8Array
): Promise<VoiceTranscribeAudioResult | null> {
  const decoded = decodePcm16WavToFloat32(wavBytes)
  if (!decoded || decoded.samples.length === 0) {
    return null
  }
  await ensureSpeechServiceFactories()
  const stt = getSpeechSttService(store)
  const owner = `voice-clip:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`
  const finals: string[] = []
  let lastPartial = ''
  let sttError: string | null = null

  const done = new Promise<void>((resolve) => {
    void stt
      .startDictation(
        modelId,
        (event) => {
          if (event.type === 'final' && event.text?.trim()) {
            finals.push(event.text.trim())
          } else if (event.type === 'partial' && event.text?.trim()) {
            lastPartial = event.text.trim()
          } else if (event.type === 'error') {
            sttError = event.error ?? 'Local speech transcription failed.'
            resolve()
          } else if (event.type === 'stopped') {
            resolve()
          }
        },
        [],
        owner,
        store.getSettings().voice
      )
      .then(async () => {
        stt.feedAudio(decoded.samples, decoded.sampleRate, owner)
        await stt.stopDictation(owner)
      })
      .catch((error: unknown) => {
        sttError = error instanceof Error ? error.message : 'Local speech transcription failed.'
        resolve()
      })
  })

  await done
  const text = (finals.join(' ').trim() || lastPartial).trim()
  if (text) {
    return { ok: true, text, engine: 'whisper-local' }
  }
  if (sttError) {
    return { ok: false, code: 'failed', message: sttError }
  }
  return {
    ok: false,
    code: 'no_speech',
    message: 'No recognizable speech was found in this recording.'
  }
}

export async function transcribeRecordedAudio(
  store: VoiceSettingsStore,
  input: VoiceTranscribeAudioInput,
  options: MacosNativeSpeechOptions = {}
): Promise<VoiceTranscribeAudioResult> {
  if (!input || typeof input.audioBase64 !== 'string' || !input.audioBase64.trim()) {
    return {
      ok: false,
      code: 'no_speech',
      message: 'No audio was provided for transcription.'
    }
  }
  if (input.audioBase64.length > MAX_BASE64_CHARS) {
    return {
      ok: false,
      code: 'failed',
      message: 'Recording is too large to transcribe.'
    }
  }

  let audioBytes: Uint8Array
  try {
    audioBytes = Buffer.from(input.audioBase64, 'base64')
  } catch {
    return {
      ok: false,
      code: 'failed',
      message: 'Invalid audio payload.'
    }
  }
  if (audioBytes.byteLength === 0) {
    return {
      ok: false,
      code: 'no_speech',
      message: 'No audio was recorded.'
    }
  }

  const settings = store.getSettings()
  const { explicitLocale, macosLocaleArg } = resolveTranscriptionLocale(settings, input.locale)
  const platform = options.platform ?? process.platform
  const configuredKind = await resolveConfiguredSttKind(store)
  const configuredModelId = settings.voice?.sttModel?.trim()

  if (configuredKind === 'cloud' && configuredModelId) {
    try {
      const cloudResult = await transcribeWithConfiguredCloud(
        configuredModelId,
        audioBytes,
        explicitLocale
      )
      if (cloudResult) {
        return cloudResult
      }
    } catch (error) {
      if (platform !== 'darwin') {
        return {
          ok: false,
          code: 'failed',
          message: error instanceof Error ? error.message : 'Cloud speech transcription failed.'
        }
      }
      // Fall back seamlessly to zero-config macOS native speech when configured cloud fails.
    }
  }

  let configuredFailure: VoiceTranscribeAudioResult | null = null
  if (configuredKind === 'whisper-local' && configuredModelId) {
    try {
      const localResult = await transcribeWithConfiguredLocalWhisper(
        store,
        configuredModelId,
        audioBytes
      )
      configuredFailure = localResult
      if (localResult?.ok || (localResult && platform !== 'darwin')) {
        return localResult
      }
    } catch {
      if (platform !== 'darwin') {
        return {
          ok: false,
          code: 'failed',
          message: 'Local speech transcription failed.'
        }
      }
    }
  }

  if (platform === 'darwin') {
    const nativeResult = await transcribeWithMacosNativeSpeech(
      {
        audioBytes,
        mimeType: input.mimeType ?? 'audio/wav',
        locale: macosLocaleArg
      },
      options
    )
    // Someone who chose a local model needs its own failure, not setup steps for Apple Speech.
    return configuredFailure &&
      !nativeResult.ok &&
      voiceFailureNeedsSetup(classifyVoiceFailure(nativeResult))
      ? configuredFailure
      : nativeResult
  }

  return {
    ok: false,
    code: 'unsupported_platform',
    message: 'Transcribing recordings on this platform needs an on-device or cloud speech model.'
  }
}
