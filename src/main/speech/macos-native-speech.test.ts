import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ProcessResult, ProcessSpec } from '@knotport/process-host/process-spec'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  bundledMacosSpeechHelperPath,
  interpretMacosSpeechHelperResult,
  MACOS_SPEECH_HELPER_EXECUTABLE,
  MACOS_SPEECH_HELPER_TIMEOUT_MS,
  macosSpeechHelperStage,
  parseMacosSpeechHelperOutput,
  transcribeWithMacosNativeSpeech
} from './macos-native-speech'

const AUDIO = new Uint8Array([1, 2, 3, 4])

function exit(overrides: Partial<ProcessResult>): ProcessResult {
  return { code: 0, signal: null, stdout: '', stderr: '', timedOut: false, ...overrides }
}

// What Knotport 0.1.6 saw: TCC aborts the helper inside requestAuthorization, before any JSON.
const TCC_ABORT = exit({
  code: null,
  signal: 'SIGABRT',
  stderr: 'knotport-speech-stage=authorization\n'
})

describe('macOS speech helper output', () => {
  it('returns the transcript and detected locale', () => {
    expect(
      parseMacosSpeechHelperOutput('{"ok":true,"text":" hello ","detectedLocale":"en-US"}\n')
    ).toEqual({ ok: true, text: 'hello', engine: 'macos-native', detectedLocale: 'en-US' })
  })

  it('treats an empty transcript as no speech', () => {
    expect(parseMacosSpeechHelperOutput('{"ok":true,"text":"  "}')).toMatchObject({
      ok: false,
      code: 'no_speech'
    })
  })

  it('keeps the helper’s own permission message', () => {
    const result = parseMacosSpeechHelperOutput(
      '{"ok":false,"code":"permission_denied","message":"Allow Knotport to use Speech Recognition."}'
    )
    expect(result).toEqual({
      ok: false,
      code: 'permission_denied',
      message: 'Allow Knotport to use Speech Recognition.'
    })
  })

  it('keeps the code for Siri and Dictation being off', () => {
    expect(
      parseMacosSpeechHelperOutput(
        '{"ok":false,"code":"dictation_disabled","message":"Siri and Dictation are disabled"}'
      )
    ).toEqual({
      ok: false,
      code: 'dictation_disabled',
      message: 'Siri and Dictation are disabled'
    })
  })

  it('reports unparsable output as a failure', () => {
    expect(parseMacosSpeechHelperOutput('not json')).toMatchObject({ ok: false, code: 'failed' })
  })

  it('reads the last stage the helper reached', () => {
    expect(
      macosSpeechHelperStage(
        'knotport-speech-stage=authorization\nnoise\nknotport-speech-stage=recognition\n'
      )
    ).toBe('recognition')
    expect(macosSpeechHelperStage('')).toBeNull()
  })
})

describe('macOS speech helper exit interpretation', () => {
  it('explains a TCC abort during authorization instead of a generic failure', () => {
    const result = interpretMacosSpeechHelperResult(TCC_ABORT)
    expect(result).toEqual({
      ok: false,
      code: 'unavailable',
      message:
        'macOS blocked Knotport from asking for Speech Recognition access (SIGABRT). Install the latest Knotport, or use an on-device speech model.'
    })
  })

  it('names the signal for a crash after authorization', () => {
    const result = interpretMacosSpeechHelperResult(
      exit({ code: null, signal: 'SIGSEGV', stderr: 'knotport-speech-stage=recognition\n' })
    )
    expect(result).toMatchObject({ ok: false, code: 'failed' })
    expect(!result.ok && result.message).toContain('stopped (SIGSEGV)')
  })

  it('names the exit code when the helper exits without output', () => {
    const result = interpretMacosSpeechHelperResult(exit({ code: 3 }))
    expect(!result.ok && result.message).toContain('exited with code 3')
  })

  it('reports a timeout', () => {
    expect(
      interpretMacosSpeechHelperResult(exit({ code: null, signal: 'SIGTERM', timedOut: true }))
    ).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('prefers the JSON the helper printed over its exit status', () => {
    expect(
      interpretMacosSpeechHelperResult(
        exit({ code: null, signal: 'SIGABRT', stdout: '{"ok":true,"text":"hi"}\n' })
      )
    ).toMatchObject({ ok: true, text: 'hi' })
  })
})

describe('transcribeWithMacosNativeSpeech', () => {
  let dir: string
  let helperPath: string
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'knotport-speech-helper-test-'))
    helperPath = join(dir, MACOS_SPEECH_HELPER_EXECUTABLE)
    await writeFile(helperPath, '#!/bin/sh\nexit 0\n')
    await chmod(helperPath, 0o755)
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    warn.mockRestore()
    await rm(dir, { recursive: true, force: true })
  })

  it('runs the helper bundled beside the app executable by default', () => {
    expect(bundledMacosSpeechHelperPath()).toBe(
      join(dirname(process.execPath), 'knotport-speech-recognition')
    )
  })

  it('never compiles or runs anything when the bundled helper is missing', async () => {
    const run = vi.fn<(spec: ProcessSpec) => Promise<ProcessResult>>()
    const result = await transcribeWithMacosNativeSpeech(
      { audioBytes: AUDIO, mimeType: 'audio/wav' },
      { platform: 'darwin', helperPath: join(dir, 'absent'), runProcess: run }
    )
    expect(run).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(!result.ok && result.message).toContain('Reinstall Knotport')
  })

  it('passes the recording to the helper and logs a TCC abort with its signal and stage', async () => {
    let audioDuringRun: Buffer | null = null
    const run = vi.fn(async (spec: ProcessSpec) => {
      audioDuringRun = await readFile(spec.args?.[0] ?? '')
      return TCC_ABORT
    })
    const result = await transcribeWithMacosNativeSpeech(
      { audioBytes: AUDIO, mimeType: 'audio/wav', locale: 'zh-CN' },
      { platform: 'darwin', helperPath, runProcess: run }
    )

    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    const spec = run.mock.calls[0]?.[0]
    expect(spec).toMatchObject({
      program: helperPath,
      timeoutMs: MACOS_SPEECH_HELPER_TIMEOUT_MS
    })
    const args = spec?.args ?? []
    expect(args[0]).toMatch(/\.wav$/)
    expect(args[1]).toBe('zh-CN')
    expect(audioDuringRun && [...audioDuringRun]).toEqual([...AUDIO])
    expect(existsSync(args[0])).toBe(false)
    expect(warn).toHaveBeenCalledWith(
      '[speech] macOS Speech Recognition helper ended without a transcript',
      expect.objectContaining({ signal: 'SIGABRT', code: null, stage: 'authorization' })
    )
  })

  it('reports a launch error by its code', async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })
    })
    const result = await transcribeWithMacosNativeSpeech(
      { audioBytes: AUDIO, mimeType: 'audio/wav' },
      { platform: 'darwin', helperPath, runProcess: run }
    )
    expect(result).toMatchObject({ ok: false, code: 'failed' })
    expect(!result.ok && result.message).toContain('(EACCES)')
  })

  it('does not log a transcript the helper returned', async () => {
    const run = vi.fn(async () => exit({ stdout: '{"ok":true,"text":"hello"}\n' }))
    await expect(
      transcribeWithMacosNativeSpeech(
        { audioBytes: AUDIO, mimeType: 'audio/wav' },
        { platform: 'darwin', helperPath, runProcess: run }
      )
    ).resolves.toMatchObject({ ok: true, text: 'hello' })
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('native helper source contract', () => {
  const source = readFile(
    join(import.meta.dirname, '../../../native/speech-recognition-macos/main.swift'),
    'utf8'
  )

  it('gives the helper its permission and recognition budgets plus launch slack', async () => {
    const text = await source
    const seconds = (name: string) =>
      Number(new RegExp(`let ${name}: TimeInterval = (\\d+)`).exec(text)?.[1])
    expect(MACOS_SPEECH_HELPER_TIMEOUT_MS).toBe(
      (seconds('authorizationSeconds') + seconds('recognitionSeconds') + 10) * 1000
    )
  })

  it('reports disabled Dictation by its error code, whatever the system language', async () => {
    const text = await source
    expect(text).toContain('error.domain == "kLSRErrorDomain" && error.code == 201')
    expect(text).toContain('.error(code: "dictation_disabled"')
  })

  it('marks the authorization stage before asking macOS for permission', async () => {
    const text = await source
    expect(text).toContain('"knotport-speech-stage=\\(name)\\n"')
    expect(text.indexOf('enterStage("authorization")')).toBeGreaterThan(-1)
    expect(text.indexOf('enterStage("authorization")')).toBeLessThan(
      text.indexOf('\nauthorizeSpeech()')
    )
  })
})
