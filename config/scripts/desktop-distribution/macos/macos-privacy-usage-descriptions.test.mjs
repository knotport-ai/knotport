import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildRecipe } from './contributor-unsigned.mjs'
import privacy from './macos-privacy-usage-descriptions.cjs'

const root = resolve(import.meta.dirname, '../../../..')
const require = createRequire(import.meta.url)
const { MACOS_PRIVACY_USAGE_DESCRIPTIONS, verifyMacPrivacyUsageDescriptions } = privacy

// The usage descriptions in the Info.plist of the Knotport 0.1.6 release.
const RELEASE_0_1_6 = {
  CFBundleIdentifier: 'ai.knotport.app',
  NSMicrophoneUsageDescription: MACOS_PRIVACY_USAGE_DESCRIPTIONS.NSMicrophoneUsageDescription,
  NSAudioCaptureUsageDescription: MACOS_PRIVACY_USAGE_DESCRIPTIONS.NSAudioCaptureUsageDescription
}

function fakePlutil(info) {
  return () => JSON.stringify(info)
}

describe('macOS privacy usage descriptions', () => {
  it('declares Speech Recognition, which TCC requires before the speech helper may ask', () => {
    for (const key of [
      'NSCalendarsFullAccessUsageDescription',
      'NSContactsUsageDescription',
      'NSRemindersFullAccessUsageDescription',
      'NSSpeechRecognitionUsageDescription',
      'NSMicrophoneUsageDescription',
      'NSAudioCaptureUsageDescription'
    ]) {
      expect(MACOS_PRIVACY_USAGE_DESCRIPTIONS[key]).toMatch(/\S/)
    }
    expect(MACOS_PRIVACY_USAGE_DESCRIPTIONS.NSSpeechRecognitionUsageDescription).toContain(
      'Speech Recognition'
    )
  })

  it('rejects an app packaged like 0.1.6, without the Speech Recognition key', () => {
    expect(() => verifyMacPrivacyUsageDescriptions('/App.app', fakePlutil(RELEASE_0_1_6))).toThrow(
      'NSSpeechRecognitionUsageDescription'
    )
    expect(() =>
      verifyMacPrivacyUsageDescriptions(
        '/App.app',
        fakePlutil({ ...RELEASE_0_1_6, NSSpeechRecognitionUsageDescription: '  ' })
      )
    ).toThrow('NSSpeechRecognitionUsageDescription')
  })

  it.each([
    'NSCalendarsFullAccessUsageDescription',
    'NSRemindersFullAccessUsageDescription',
    'NSContactsUsageDescription'
  ])('requires %s in the packaged app', (key) => {
    const info = { ...MACOS_PRIVACY_USAGE_DESCRIPTIONS, [key]: '' }
    expect(() => verifyMacPrivacyUsageDescriptions('/App.app', fakePlutil(info))).toThrow(key)
  })

  it('accepts an app whose Info.plist carries every description', () => {
    const run = (program, args) => {
      expect(program).toBe('/usr/bin/plutil')
      expect(args.at(-1)).toBe('/App.app/Contents/Info.plist')
      return JSON.stringify({ ...RELEASE_0_1_6, ...MACOS_PRIVACY_USAGE_DESCRIPTIONS })
    }
    expect(() => verifyMacPrivacyUsageDescriptions('/App.app', run)).not.toThrow()
  })

  it.runIf(process.platform === 'darwin')('reads a real XML Info.plist with plutil', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'knotport-privacy-plist-'))
    try {
      const app = join(scratch, 'Knotport.app')
      mkdirSync(join(app, 'Contents'), { recursive: true })
      const plist = join(app, 'Contents', 'Info.plist')
      writeFileSync(plist, JSON.stringify(RELEASE_0_1_6))
      execFileSync('/usr/bin/plutil', ['-convert', 'xml1', plist])
      expect(() => verifyMacPrivacyUsageDescriptions(app)).toThrow(
        'NSSpeechRecognitionUsageDescription'
      )
      writeFileSync(
        plist,
        JSON.stringify({ ...RELEASE_0_1_6, ...MACOS_PRIVACY_USAGE_DESCRIPTIONS })
      )
      execFileSync('/usr/bin/plutil', ['-convert', 'xml1', plist])
      expect(() => verifyMacPrivacyUsageDescriptions(app)).not.toThrow()
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  it('is part of the public release Info.plist', () => {
    const stagedPath = require.resolve('../../../electron-builder.unsigned.config.cjs')
    const configPath = require.resolve('../../../electron-builder.public-mac.config.cjs')
    require.cache[stagedPath] = {
      exports: {
        appId: 'ai.knotport.app',
        directories: { app: '/fixture/staged-app' },
        mac: { icon: '/fixture/Knotport.icns', identity: null }
      }
    }
    try {
      expect(require(configPath).mac.extendInfo).toMatchObject(MACOS_PRIVACY_USAGE_DESCRIPTIONS)
    } finally {
      delete require.cache[configPath]
      delete require.cache[stagedPath]
    }
  })
})

describe('bundled macOS speech helper', () => {
  it('is built and staged beside the app executable for every macOS package', () => {
    const recipe = buildRecipe('darwin', 'arm64')
    expect(recipe.required.macos).toContainEqual({
      source: 'native/speech-recognition-macos/.build/release/knotport-speech-recognition',
      file: 'knotport-speech-recognition'
    })
    expect(recipe.commands).toContainEqual([
      'pnpm',
      'run',
      'build:speech-recognition-macos',
      '--single-arch'
    ])
    expect(recipe.nativeFolders).toContain('native/speech-recognition-macos/.build/release')
  })

  it('builds from the native Swift source', () => {
    const script = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts[
      'build:speech-recognition-macos'
    ]
    expect(script).toBe('node config/scripts/native-build/macos/build-speech-recognition-macos.mjs')
    expect(existsSync(join(root, script.split(' ')[1]))).toBe(true)
    expect(existsSync(join(root, 'native/speech-recognition-macos/main.swift'))).toBe(true)
  })
})
