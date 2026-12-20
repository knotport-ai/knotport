const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

// macOS attributes a privacy request from a child process, such as the bundled Speech helper, to
// Knotport.app. Without the matching key in Knotport's Info.plist, TCC aborts the requesting process.
const MACOS_PRIVACY_USAGE_DESCRIPTIONS = {
  NSCalendarsFullAccessUsageDescription:
    'Knotport lets bots you connect read calendar events and create or update events you approve.',
  NSRemindersFullAccessUsageDescription:
    'Knotport lets bots you connect read reminders and create, update or complete reminders you approve.',
  NSContactsUsageDescription:
    'Knotport lets bots you connect look up specific contacts by name, email address, or phone number.',
  NSMicrophoneUsageDescription:
    'Knotport uses the microphone for voice input or when included in Listening Copilot.',
  NSAudioCaptureUsageDescription:
    'Listening Copilot transcribes the selected app, or all system audio when you choose Record all.',
  NSSpeechRecognitionUsageDescription:
    'Knotport uses macOS Speech Recognition to turn your voice input into text.'
}

/** Fails the build when the packaged app's Info.plist lacks any privacy usage description. */
function verifyMacPrivacyUsageDescriptions(appPath, run = execFileSync) {
  const plist = join(appPath, 'Contents', 'Info.plist')
  const info = JSON.parse(
    run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' })
  )
  const missing = Object.keys(MACOS_PRIVACY_USAGE_DESCRIPTIONS).filter(
    (key) => typeof info?.[key] !== 'string' || info[key].trim() === ''
  )
  if (missing.length > 0) {
    throw new Error(`The packaged macOS app is missing ${missing.join(', ')} in its Info.plist`)
  }
}

module.exports = { MACOS_PRIVACY_USAGE_DESCRIPTIONS, verifyMacPrivacyUsageDescriptions }
