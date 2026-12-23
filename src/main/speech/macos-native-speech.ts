// Zero-config macOS transcription through the bundled Apple Speech helper (native/speech-recognition-macos).
import { access, constants } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { runProcess } from '@knotport/process-host'
import type { ProcessResult, ProcessSpec } from '@knotport/process-host/process-spec'
import type {
  VoiceTranscribeAudioResult,
  VoiceTranscriptionErrorCode
} from '../../shared/speech/voice-transcription-types'
import { createTemporaryAudio } from './temporary-audio'
import {
  audioExtensionForMimeType,
  buildMacosAutoLocaleArg,
  normalizeMacosSpeechLocale,
  resolveMacosSpeechLocaleArg
} from './macos-speech-locales'

export {
  audioExtensionForMimeType,
  buildMacosAutoLocaleArg,
  normalizeMacosSpeechLocale,
  resolveMacosSpeechLocaleArg
}

export const MACOS_SPEECH_HELPER_EXECUTABLE = 'knotport-speech-recognition'
// The helper waits up to 30 s for permission and 60 s for recognition; 10 s covers launch.
export const MACOS_SPEECH_HELPER_TIMEOUT_MS = 100_000
const HELPER_MAX_OUTPUT_BYTES = 2 * 1024 * 1024
const MAX_AUDIO_BYTES = 16 * 1024 * 1024
const STDERR_LOG_CHARS = 2_000
const MODEL_FALLBACK = 'or use an on-device speech model.'

export type MacosNativeSpeechOptions = {
  platform?: NodeJS.Platform
  /** Defaults to the helper bundled beside the app executable. */
  helperPath?: string
  runProcess?: (spec: ProcessSpec) => Promise<ProcessResult>
}

export function bundledMacosSpeechHelperPath(): string {
  return join(dirname(process.execPath), MACOS_SPEECH_HELPER_EXECUTABLE)
}

function isValidErrorCode(value: unknown): value is VoiceTranscriptionErrorCode {
  return (
    value === 'permission_denied' ||
    value === 'dictation_disabled' ||
    value === 'timeout' ||
    value === 'unavailable' ||
    value === 'no_speech' ||
    value === 'unsupported_platform' ||
    value === 'failed'
  )
}

export function parseMacosSpeechHelperOutput(stdout: string): VoiceTranscribeAudioResult {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const lastLine = lines.at(-1)
  if (!lastLine) {
    return {
      ok: false,
      code: 'failed',
      message: 'Speech Recognition returned an empty response.'
    }
  }
  try {
    const parsed = JSON.parse(lastLine) as {
      ok?: unknown
      text?: unknown
      code?: unknown
      message?: unknown
      detectedLocale?: unknown
    }
    if (parsed.ok === true && typeof parsed.text === 'string') {
      const trimmed = parsed.text.trim()
      if (!trimmed) {
        return {
          ok: false,
          code: 'no_speech',
          message: 'No recognizable speech was found in this recording.'
        }
      }
      const detectedLocale =
        typeof parsed.detectedLocale === 'string' && parsed.detectedLocale.trim()
          ? parsed.detectedLocale.trim()
          : undefined
      return {
        ok: true,
        text: trimmed,
        engine: 'macos-native',
        ...(detectedLocale ? { detectedLocale } : {})
      }
    }
    const code: VoiceTranscriptionErrorCode = isValidErrorCode(parsed.code) ? parsed.code : 'failed'
    const message =
      typeof parsed.message === 'string' && parsed.message.trim()
        ? parsed.message.trim()
        : 'Speech Recognition could not transcribe this recording.'
    return { ok: false, code, message }
  } catch {
    return {
      ok: false,
      code: 'failed',
      message: 'Unable to parse Speech Recognition output.'
    }
  }
}

/** The last `knotport-speech-stage=` marker the helper wrote before it ended. */
export function macosSpeechHelperStage(stderr: string): string | null {
  const stages = [...stderr.matchAll(/^knotport-speech-stage=([a-z-]+)$/gm)]
  return stages.at(-1)?.[1] ?? null
}

/** Maps the helper's exit to a transcript or to an error the composer can show as is. */
export function interpretMacosSpeechHelperResult(
  result: ProcessResult
): VoiceTranscribeAudioResult {
  if (result.stdout.trim()) {
    return parseMacosSpeechHelperOutput(result.stdout)
  }
  if (result.timedOut) {
    return { ok: false, code: 'timeout', message: 'Speech Recognition timed out. Try again.' }
  }
  if (result.signal && macosSpeechHelperStage(result.stderr) === 'authorization') {
    // TCC aborts a process whose permission request comes from an app without a usage string, so
    // System Settings has no switch for it: only another build or engine helps.
    return {
      ok: false,
      code: 'unavailable',
      message: `macOS blocked Knotport from asking for Speech Recognition access (${result.signal}). Install the latest Knotport, ${MODEL_FALLBACK}`
    }
  }
  const ending = result.signal ? `stopped (${result.signal})` : `exited with code ${result.code}`
  return {
    ok: false,
    code: 'failed',
    message: `The macOS Speech Recognition helper ${ending} before returning a transcript. Try again, ${MODEL_FALLBACK}`
  }
}

function logHelperFailure(helperPath: string, result: ProcessResult): void {
  console.warn('[speech] macOS Speech Recognition helper ended without a transcript', {
    helperPath,
    code: result.code,
    signal: result.signal,
    timedOut: result.timedOut,
    stage: macosSpeechHelperStage(result.stderr),
    stderr: result.stderr.slice(-STDERR_LOG_CHARS)
  })
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export async function transcribeWithMacosNativeSpeech(
  params: {
    audioBytes: Uint8Array
    mimeType?: string
    locale?: string
    autoHintLocales?: readonly (string | undefined)[]
  },
  options: MacosNativeSpeechOptions = {}
): Promise<VoiceTranscribeAudioResult> {
  const platform = options.platform ?? process.platform
  if (platform !== 'darwin') {
    return {
      ok: false,
      code: 'unsupported_platform',
      message: 'System speech transcription is only built in on macOS.'
    }
  }
  if (params.audioBytes.byteLength === 0) {
    return {
      ok: false,
      code: 'no_speech',
      message: 'No audio was recorded.'
    }
  }
  if (params.audioBytes.byteLength > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      code: 'failed',
      message: 'Recording is too large to transcribe.'
    }
  }

  const helperPath = options.helperPath ?? bundledMacosSpeechHelperPath()
  if (!(await isExecutable(helperPath))) {
    console.warn('[speech] macOS Speech Recognition helper is missing', { helperPath })
    return {
      ok: false,
      code: 'unavailable',
      message: `This Knotport build is missing its macOS Speech Recognition helper. Reinstall Knotport, ${MODEL_FALLBACK}`
    }
  }

  const run = options.runProcess ?? runProcess
  const audio = createTemporaryAudio(audioExtensionForMimeType(params.mimeType))
  let result: ProcessResult
  try {
    await audio.write(params.audioBytes)
    result = await run({
      program: helperPath,
      args: [audio.path, resolveMacosSpeechLocaleArg(params.locale, params.autoHintLocales)],
      timeoutMs: MACOS_SPEECH_HELPER_TIMEOUT_MS,
      maxOutputBytes: HELPER_MAX_OUTPUT_BYTES
    })
  } catch (error) {
    console.warn('[speech] macOS Speech Recognition could not run', { helperPath, error })
    const reason = errorCode(error) ?? (error instanceof Error ? error.message : 'error')
    return {
      ok: false,
      code: 'failed',
      message: `macOS Speech Recognition could not run (${reason}). Try again, ${MODEL_FALLBACK}`
    }
  } finally {
    await audio.dispose()
  }
  const outcome = interpretMacosSpeechHelperResult(result)
  if (!outcome.ok && !result.stdout.trim()) {
    logHelperFailure(helperPath, result)
  }
  return outcome
}
