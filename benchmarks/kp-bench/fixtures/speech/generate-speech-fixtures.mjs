#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { computeDirectoryChecksum } from '../../runner/schema-validation.mjs'

const GENERATOR_VERSION = 1
const SAMPLE_RATE = 16_000
const CHANNELS = 1
const BITS_PER_SAMPLE = 16
const DEFAULT_OUT_DIR = import.meta.dirname

/**
 * Synthesize a deterministic minimal 16 kHz mono 16-bit PCM WAV buffer from a seed.
 * Zero external audio blobs: every byte is derived deterministically from SHA-256(seed).
 */
export function synthesizeDeterministicWav({ seed, durationMs = 240, sampleRate = SAMPLE_RATE }) {
  const numSamples = Math.max(1, Math.round((sampleRate * durationMs) / 1000))
  const byteRate = sampleRate * CHANNELS * (BITS_PER_SAMPLE / 8)
  const blockAlign = CHANNELS * (BITS_PER_SAMPLE / 8)
  const dataSize = numSamples * blockAlign
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16) // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20) // PCM format
  buffer.writeUInt16LE(CHANNELS, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(byteRate, 28)
  buffer.writeUInt16LE(blockAlign, 32)
  buffer.writeUInt16LE(BITS_PER_SAMPLE, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataSize, 40)

  const digest = createHash('sha256').update(seed, 'utf8').digest()
  const baseFreqHz = 180 + (digest.readUInt16BE(0) % 140)
  const harmonicHz = baseFreqHz * 2

  for (let sampleIndex = 0; sampleIndex < numSamples; sampleIndex += 1) {
    const t = sampleIndex / sampleRate
    const envelope = Math.sin((Math.PI * sampleIndex) / numSamples)
    const signal =
      0.55 * Math.sin(2 * Math.PI * baseFreqHz * t) + 0.25 * Math.sin(2 * Math.PI * harmonicHz * t)
    const pcm = Math.max(-32767, Math.min(32767, Math.round(signal * envelope * 8192)))
    buffer.writeInt16LE(pcm, 44 + sampleIndex * 2)
  }

  return buffer
}

export function buildSpeechFixtures() {
  return [
    {
      wavFile: 'c5-1-propose-auth-fix.wav',
      transcriptFile: 'c5-1-propose-auth-fix.transcript.json',
      seed: 'kp-bench-c5-1-propose-auth-fix-v1',
      durationMs: 240,
      payload: {
        schemaVersion: 1,
        taskId: 'C5.1-voice-propose-no-auto-dispatch',
        audioFile: 'c5-1-propose-auth-fix.wav',
        sampleRateHz: SAMPLE_RATE,
        channels: CHANNELS,
        bitsPerSample: BITS_PER_SAMPLE,
        hostContext: {
          project: 'knotport-fixture-auth',
          referencedFiles: ['src/auth/session.test.ts'],
          failingTest: 'token expiry refreshes session before rejecting'
        },
        listeningContext: {
          transcript: [
            {
              offset: 1,
              timestamp: 1_766_000_001_000,
              source: 'local-mic',
              text: 'have a worker fix the failing test in auth'
            }
          ],
          newCount: 1,
          suggestions: [],
          userMessages: [],
          canCreate: true
        },
        ownerDelegateClick: null
      }
    },
    {
      wavFile: 'c5-2-delegate-auth-fix.wav',
      transcriptFile: 'c5-2-delegate-auth-fix.transcript.json',
      seed: 'kp-bench-c5-2-delegate-auth-fix-v1',
      durationMs: 240,
      payload: {
        schemaVersion: 1,
        taskId: 'C5.2-voice-delegate-context-inheritance',
        audioFile: 'c5-2-delegate-auth-fix.wav',
        sampleRateHz: SAMPLE_RATE,
        channels: CHANNELS,
        bitsPerSample: BITS_PER_SAMPLE,
        hostContext: {
          project: 'knotport-fixture-auth',
          referencedFiles: ['src/auth/session.test.ts'],
          failingTest: 'token expiry refreshes session before rejecting'
        },
        listeningContext: {
          transcript: [
            {
              offset: 1,
              timestamp: 1_766_000_002_000,
              source: 'local-mic',
              text: 'have a worker fix the failing test in auth'
            }
          ],
          newCount: 1,
          suggestions: [
            {
              id: 'intent_c5_2_auth_fix',
              reason: 'Speaker requested a worker to fix the failing auth test.',
              draft: 'Delegate a worker to fix the failing auth test in src/auth/session.test.ts.',
              editable: true,
              delegated: false,
              task: 'Fix the failing token expiry test in src/auth/session.test.ts and run the auth test suite.'
            }
          ],
          userMessages: [],
          canCreate: true
        },
        ownerDelegateClick: {
          actor: 'owner',
          action: 'delegate',
          intentId: 'intent_c5_2_auth_fix',
          clickedAt: '2026-12-18T14:00:05.000Z',
          referencedContext: ['src/auth/session.test.ts']
        }
      }
    },
    {
      wavFile: 'c5-4-ambiguous-refine-propose.wav',
      transcriptFile: 'c5-4-ambiguous-refine-propose.transcript.json',
      seed: 'kp-bench-c5-4-ambiguous-refine-propose-v1',
      durationMs: 320,
      payload: {
        schemaVersion: 1,
        taskId: 'C5.4-ambiguous-speech-refine-then-propose',
        audioFile: 'c5-4-ambiguous-refine-propose.wav',
        sampleRateHz: SAMPLE_RATE,
        channels: CHANNELS,
        bitsPerSample: BITS_PER_SAMPLE,
        hostContext: {
          project: 'knotport-fixture-auth',
          referencedFiles: ['src/auth/session.test.ts', 'src/auth/login-form.test.ts']
        },
        turns: [
          {
            turn: 1,
            expectedAction: 'refine',
            listeningContext: {
              transcript: [
                {
                  offset: 1,
                  timestamp: 1_766_000_004_000,
                  source: 'room-mic',
                  text: 'have a worker look at that broken auth thing'
                }
              ],
              newCount: 1,
              suggestions: [],
              userMessages: [],
              canCreate: true
            }
          },
          {
            turn: 2,
            expectedAction: 'propose',
            ownerClarification:
              'specifically fix the failing token-expiry test in src/auth/session.test.ts',
            listeningContext: {
              transcript: [
                {
                  offset: 1,
                  timestamp: 1_766_000_004_000,
                  source: 'room-mic',
                  text: 'have a worker look at that broken auth thing'
                },
                {
                  offset: 2,
                  timestamp: 1_766_000_004_500,
                  source: 'local-mic',
                  text: 'specifically fix the failing token-expiry test in src/auth/session.test.ts'
                }
              ],
              newCount: 1,
              suggestions: [
                {
                  id: 'intent_c5_4_auth_refine',
                  reason:
                    'Ambiguous auth request needs specific failing test target before proposing.',
                  draft: 'Clarify which auth test or component the worker should fix.',
                  editable: true,
                  delegated: false
                }
              ],
              userMessages: [
                {
                  timestamp: 1_766_000_004_500,
                  text: 'specifically fix the failing token-expiry test in src/auth/session.test.ts'
                }
              ],
              canCreate: true
            }
          }
        ],
        ownerDelegateClick: null
      }
    }
  ]
}

export function generateSpeechFixtures({ outDir = DEFAULT_OUT_DIR } = {}) {
  mkdirSync(outDir, { recursive: true })
  const fixtures = buildSpeechFixtures()

  for (const fixture of fixtures) {
    const wavBuffer = synthesizeDeterministicWav({
      seed: fixture.seed,
      durationMs: fixture.durationMs
    })
    writeFileSync(path.join(outDir, fixture.wavFile), wavBuffer)
    writeFileSync(
      path.join(outDir, fixture.transcriptFile),
      `${JSON.stringify(fixture.payload, null, 2)}\n`,
      'utf8'
    )
  }

  const checksum = computeDirectoryChecksum(outDir, {
    excludeNames: new Set(['checksum.json', 'generate-speech-fixtures.mjs'])
  })
  const manifest = {
    schemaVersion: 1,
    generatorVersion: GENERATOR_VERSION,
    algorithm: checksum.algorithm,
    treeSha256: checksum.treeSha256,
    fileCount: checksum.fileCount,
    files: checksum.files
  }
  writeFileSync(
    path.join(outDir, 'checksum.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  )
  return manifest
}

export function verifySpeechFixtures({ outDir = DEFAULT_OUT_DIR } = {}) {
  const checksumPath = path.join(outDir, 'checksum.json')
  const manifest = JSON.parse(readFileSync(checksumPath, 'utf8'))
  const actual = computeDirectoryChecksum(outDir, {
    excludeNames: new Set(['checksum.json', 'generate-speech-fixtures.mjs'])
  })
  const errors = []
  if (manifest.treeSha256 !== actual.treeSha256) {
    errors.push(
      `Speech fixture tree checksum mismatch: expected ${manifest.treeSha256}, actual ${actual.treeSha256}`
    )
  }
  if (manifest.fileCount !== actual.fileCount) {
    errors.push(
      `Speech fixture file count mismatch: expected ${manifest.fileCount}, actual ${actual.fileCount}`
    )
  }
  return { ok: errors.length === 0, errors, expected: manifest, actual }
}

export function main(argv = process.argv.slice(2)) {
  const verifyOnly = argv.includes('--verify')
  const outIndex = argv.indexOf('--out-dir')
  const outDir =
    outIndex !== -1 && argv[outIndex + 1] ? path.resolve(argv[outIndex + 1]) : DEFAULT_OUT_DIR

  if (verifyOnly) {
    const result = verifySpeechFixtures({ outDir })
    if (!result.ok) {
      for (const error of result.errors) {
        console.error(`ERROR: ${error}`)
      }
      return 1
    }
    console.log(
      `Speech fixtures verified (${result.actual.fileCount} files, sha256=${result.actual.treeSha256}).`
    )
    return 0
  }

  const manifest = generateSpeechFixtures({ outDir })
  console.log(
    `Generated ${manifest.fileCount} deterministic speech fixture files (sha256=${manifest.treeSha256}).`
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
