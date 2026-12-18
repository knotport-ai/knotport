import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as z from 'zod'

// Voice input needs the OS to allow the microphone and speech recognition. A missing iOS usage string is not a
// refusal: iOS ends the app when the permission is asked. Android hides the recognition service from an app that
// doesn't declare it queries one. These pin the declarations that ship in every build, on both platforms.

const read = (relativeToThisFile: string) =>
  readFileSync(new URL(relativeToThisFile, import.meta.url), 'utf8')

const IOS_VOICE_USAGE_KEYS = [
  'NSMicrophoneUsageDescription',
  'NSSpeechRecognitionUsageDescription'
] as const

const appConfigSchema = z.object({
  expo: z.object({
    ios: z.object({ infoPlist: z.record(z.string(), z.unknown()) }),
    android: z.object({
      permissions: z.array(z.string()),
      blockedPermissions: z.array(z.string()).optional()
    }),
    locales: z.record(z.string(), z.string())
  })
})

const nativeLocaleSchema = z.object({ ios: z.record(z.string(), z.string()) })

const appConfig = appConfigSchema.parse(JSON.parse(read('../../../app.json'))).expo

const speechModuleManifest = read(
  '../../../packages/expo-two-way-audio/android/src/main/AndroidManifest.xml'
)

describe('iOS voice privacy declarations', () => {
  it.each(IOS_VOICE_USAGE_KEYS)('app.json declares %s', (key) => {
    const value = appConfig.ios.infoPlist[key]
    expect(typeof value === 'string' && value.trim().length > 0).toBe(true)
  })

  it('every shipped language explains both voice permissions', () => {
    const tags = Object.keys(appConfig.locales)
    expect(tags.length).toBeGreaterThanOrEqual(11)
    for (const tag of tags) {
      const file = appConfig.locales[tag]
      const strings = nativeLocaleSchema.parse(JSON.parse(read(`../../../${file}`))).ios
      for (const key of IOS_VOICE_USAGE_KEYS) {
        expect(strings[key]?.trim(), `${file} ${key}`).toBeTruthy()
      }
    }
  })
})

describe('Android voice permission declarations', () => {
  it('app.json asks for the microphone and never blocks it', () => {
    expect(appConfig.android.permissions).toContain('RECORD_AUDIO')
    const blocked = appConfig.android.blockedPermissions ?? []
    expect(blocked).not.toContain('RECORD_AUDIO')
    expect(blocked).not.toContain('android.permission.RECORD_AUDIO')
  })

  it('the speech module declares the microphone and queries the recognition service', () => {
    expect(speechModuleManifest).toMatch(
      /<uses-permission\s+android:name="android\.permission\.RECORD_AUDIO"\s*\/>/
    )
    expect(speechModuleManifest).toMatch(
      /<queries>\s*<intent>\s*<action\s+android:name="android\.speech\.RecognitionService"\s*\/>\s*<\/intent>\s*<\/queries>/
    )
  })

  it('the query is still needed: the module drives the platform SpeechRecognizer', () => {
    const engine = read(
      '../../../packages/expo-two-way-audio/android/src/main/java/expo/modules/twowayaudio/PlatformSpeechEngine.kt'
    )
    expect(engine).toContain('SpeechRecognizer.createOnDeviceSpeechRecognizer')
    // A permission refusal reaches the page as its own reason, so This phone can say how to fix it.
    expect(engine).toMatch(/ERROR_INSUFFICIENT_PERMISSIONS\s*->\s*"permission-denied"/)
  })
})
