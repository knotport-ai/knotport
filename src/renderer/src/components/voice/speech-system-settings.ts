import { toast } from 'sonner'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { translate } from '@/i18n/i18n'
import { isTauriLocalDesktop } from '@/web/preload-api/local-desktop/tauri-local-desktop'
import type { MacosSettingsPaneId } from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'
import type { VoiceFailureKind } from '../../../../shared/speech/voice-transcription-failure'

export type SpeechSettingsPane = Extract<
  MacosSettingsPaneId,
  'dictation' | 'speech-recognition' | 'microphone'
>

const PANE_BY_FAILURE: Partial<Record<VoiceFailureKind, SpeechSettingsPane>> = {
  dictation_disabled: 'dictation',
  speech_permission_denied: 'speech-recognition',
  microphone_permission_denied: 'microphone'
}

/** False in a browser, whose computer is not the one this app runs on. */
export function isLocalDesktopWindow(): boolean {
  return !isPairedWebClientWindow() || isTauriLocalDesktop()
}

/** The System Settings pane that fixes this failure, where this window can open one. */
export function speechSettingsPaneFor(kind: VoiceFailureKind): SpeechSettingsPane | null {
  return getRendererAppPlatform() === 'darwin' && isLocalDesktopWindow()
    ? (PANE_BY_FAILURE[kind] ?? null)
    : null
}

export function speechSettingsPaneLabel(pane: SpeechSettingsPane): string {
  switch (pane) {
    case 'dictation':
      return translate('voice.recovery.openDictationSettings', 'Open Dictation Settings')
    case 'speech-recognition':
      return translate('voice.recovery.openSpeechSettings', 'Open Speech Settings')
    case 'microphone':
      return translate('voice.recovery.openMicrophoneSettings', 'Open Microphone Settings')
  }
}

export async function openSpeechSettingsPane(pane: SpeechSettingsPane): Promise<void> {
  try {
    await window.api.developerPermissions.openSettings({ id: pane })
  } catch {
    toast.error(
      translate(
        'voice.recovery.openSettingsFailed',
        'Could not open System Settings. Open it from the Apple menu.'
      )
    )
  }
}
