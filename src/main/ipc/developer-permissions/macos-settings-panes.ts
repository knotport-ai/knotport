import { shell } from 'electron'
import type { MacosSettingsPaneId } from '../../../shared/app-lifecycle/permissions/developer-permissions-types'

const PRIVACY_AND_SECURITY =
  'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension'
const PRIVACY = 'x-apple.systempreferences:com.apple.preference.security'

/** The only System Settings links Knotport opens for a pane; later entries are fallbacks. */
const SETTINGS_PANE_URLS: Readonly<Record<MacosSettingsPaneId, readonly string[]>> = {
  camera: [`${PRIVACY}?Privacy_Camera`],
  microphone: [`${PRIVACY}?Privacy_Microphone`],
  screen: [`${PRIVACY}?Privacy_ScreenCapture`],
  accessibility: [`${PRIVACY}?Privacy_Accessibility`],
  'full-disk-access': [`${PRIVACY}?Privacy_AllFiles`],
  'files-and-folders': [`${PRIVACY}?Privacy_FilesAndFolders`],
  automation: [`${PRIVACY}?Privacy_Automation`],
  'local-network': [`${PRIVACY_AND_SECURITY}?Privacy_LocalNetwork`],
  bluetooth: [`${PRIVACY}?Privacy_Bluetooth`],
  usb: [PRIVACY_AND_SECURITY],
  'speech-recognition': [`${PRIVACY}?Privacy_SpeechRecognition`],
  // macOS 12 and earlier only know the older Keyboard pane.
  dictation: [
    'x-apple.systempreferences:com.apple.Keyboard-Settings.extension?Dictation',
    'x-apple.systempreferences:com.apple.preference.keyboard?Dictation'
  ]
}

function isMacosSettingsPaneId(id: unknown): id is MacosSettingsPaneId {
  return typeof id === 'string' && Object.hasOwn(SETTINGS_PANE_URLS, id)
}

/** Opens a pane by name. The renderer never supplies a URL, and an unknown name opens nothing. */
export async function openMacosSettingsPane(id: unknown): Promise<void> {
  if (!isMacosSettingsPaneId(id)) {
    throw new Error('Unknown System Settings pane.')
  }
  let failure: unknown
  for (const url of SETTINGS_PANE_URLS[id]) {
    try {
      await shell.openExternal(url)
      return
    } catch (error) {
      failure = error
    }
  }
  throw failure
}
