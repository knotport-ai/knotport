// Zero-config macOS native speech transcription using Apple Speech.framework (SFSpeechRecognizer).
import { execFile as nodeExecFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  VoiceTranscribeAudioResult,
  VoiceTranscriptionErrorCode
} from '../../shared/speech/voice-transcription-types'
import {
  MACOS_SPEECH_HELPER_SWIFT_SOURCE,
  MACOS_SPEECH_HELPER_TIMEOUT_MS
} from './macos-speech-helper-source'
import {
  audioExtensionForMimeType,
  buildMacosAutoLocaleArg,
  normalizeMacosSpeechLocale,
  resolveMacosSpeechLocaleArg
} from './macos-speech-locales'

export {
  audioExtensionForMimeType,
  buildMacosAutoLocaleArg,
  MACOS_SPEECH_HELPER_SWIFT_SOURCE,
  normalizeMacosSpeechLocale,
  resolveMacosSpeechLocaleArg
}

const execFileAsync = promisify(nodeExecFile)

const SWIFTC_PATH = '/usr/bin/swiftc'
const COMPILE_TIMEOUT_MS = 60_000
const MAX_AUDIO_BYTES = 16 * 1024 * 1024

export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number }
) => Promise<{ stdout: string; stderr: string }>

export type MacosNativeSpeechOptions = {
  platform?: NodeJS.Platform
  userDataDir?: string
  execFile?: ExecFileLike
  swiftcPath?: string
}

const compileInFlightByDir = new Map<string, Promise<string>>()

export function macosSpeechHelperHash(source = MACOS_SPEECH_HELPER_SWIFT_SOURCE): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 12)
}

function isValidErrorCode(value: unknown): value is VoiceTranscriptionErrorCode {
  return (
    value === 'permission_denied' ||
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

async function resolveDefaultUserDataDir(): Promise<string> {
  try {
    const electron = await import('electron')
    if (electron.app && typeof electron.app.getPath === 'function') {
      return electron.app.getPath('userData')
    }
  } catch {
    // Non-Electron test or CLI context falls back to OS temp dir.
  }
  return path.join(os.tmpdir(), 'knotport-speech')
}

async function fileExists(target: string): Promise<boolean> {
  try {
    const info = await stat(target)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

async function pruneOldHelperBinaries(helpersDir: string, keepFileName: string): Promise<void> {
  try {
    const entries = await readdir(helpersDir)
    await Promise.all(
      entries
        .filter((name) => name.startsWith('knotport-speech-helper-') && name !== keepFileName)
        .map((name) => unlink(path.join(helpersDir, name)).catch(() => undefined))
    )
  } catch {
    // Ignore best-effort cleanup errors.
  }
}

export async function ensureMacosSpeechHelperBinary(
  options: MacosNativeSpeechOptions = {}
): Promise<string> {
  const userDataDir = options.userDataDir ?? (await resolveDefaultUserDataDir())
  const helpersDir = path.join(userDataDir, 'native-helpers')
  const fileName = `knotport-speech-helper-${macosSpeechHelperHash()}`
  const binaryPath = path.join(helpersDir, fileName)

  if (await fileExists(binaryPath)) {
    return binaryPath
  }

  const cacheKey = `${helpersDir}:${fileName}`
  const existing = compileInFlightByDir.get(cacheKey)
  if (existing) {
    return existing
  }

  const execFn = options.execFile ?? defaultExecFile
  const swiftc = options.swiftcPath ?? SWIFTC_PATH

  const compilePromise = (async () => {
    await mkdir(helpersDir, { recursive: true })
    if (await fileExists(binaryPath)) {
      return binaryPath
    }
    const suffix = randomUUID().slice(0, 8)
    const sourcePath = path.join(helpersDir, `${fileName}-${suffix}.swift`)
    const tempBinaryPath = path.join(helpersDir, `${fileName}-${suffix}.tmp`)
    try {
      await writeFile(sourcePath, MACOS_SPEECH_HELPER_SWIFT_SOURCE, 'utf8')
      await execFn(
        swiftc,
        [
          '-O',
          '-framework',
          'Speech',
          '-framework',
          'Foundation',
          '-framework',
          'AVFoundation',
          sourcePath,
          '-o',
          tempBinaryPath
        ],
        {
          timeout: COMPILE_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024
        }
      )
      await rename(tempBinaryPath, binaryPath)
      void pruneOldHelperBinaries(helpersDir, fileName)
      return binaryPath
    } catch (error) {
      await unlink(tempBinaryPath).catch(() => undefined)
      throw error
    } finally {
      await unlink(sourcePath).catch(() => undefined)
    }
  })()

  compileInFlightByDir.set(cacheKey, compilePromise)
  try {
    return await compilePromise
  } finally {
    if (compileInFlightByDir.get(cacheKey) === compilePromise) {
      compileInFlightByDir.delete(cacheKey)
    }
  }
}

async function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number }
): Promise<{ stdout: string; stderr: string }> {
  const result = await execFileAsync(file, [...args], {
    timeout: options.timeout,
    maxBuffer: options.maxBuffer,
    encoding: 'utf8'
  })
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? '')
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

  const execFn = options.execFile ?? defaultExecFile
  let helperPath: string
  try {
    helperPath = await ensureMacosSpeechHelperBinary(options)
  } catch {
    return {
      ok: false,
      code: 'unavailable',
      message:
        'macOS System Speech helper could not be prepared. Install Xcode Command Line Tools or configure a speech model in Settings → Voice.'
    }
  }

  const ext = audioExtensionForMimeType(params.mimeType)
  const tempAudioPath = path.join(os.tmpdir(), `knotport-voice-${randomUUID()}${ext}`)
  try {
    await writeFile(tempAudioPath, params.audioBytes)
    const localeArg = resolveMacosSpeechLocaleArg(params.locale, params.autoHintLocales)
    const args = [tempAudioPath, localeArg]
    const { stdout } = await execFn(helperPath, args, {
      timeout: MACOS_SPEECH_HELPER_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024
    })
    return parseMacosSpeechHelperOutput(stdout)
  } catch (error) {
    const stdout =
      typeof error === 'object' && error !== null && 'stdout' in error
        ? String((error as { stdout?: unknown }).stdout ?? '')
        : ''
    if (stdout.trim()) {
      return parseMacosSpeechHelperOutput(stdout)
    }
    if (
      error instanceof Error &&
      'killed' in error &&
      error.killed === true &&
      'signal' in error &&
      error.signal === 'SIGTERM'
    ) {
      return { ok: false, code: 'timeout', message: 'Speech Recognition timed out. Try again.' }
    }
    return {
      ok: false,
      code: 'failed',
      message: 'The macOS Speech Recognition helper failed before returning a transcript.'
    }
  } finally {
    await unlink(tempAudioPath).catch(() => undefined)
  }
}
