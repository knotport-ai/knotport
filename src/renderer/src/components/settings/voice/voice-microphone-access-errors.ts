import { translate } from '@/i18n/i18n'

function readMediaDeviceError(error: unknown): { name: string; message?: string } {
  if (!error || typeof error !== 'object') {
    return { name: '' }
  }
  // Coalesce nullable own name/message fields before String conversion so users cannot see literal undefined.
  const name = 'name' in error ? String(error.name ?? '') : ''
  const message = 'message' in error ? String(error.message ?? '').trim() || undefined : undefined
  return { name, message }
}

export function isMicrophonePermissionDenied(error: unknown): boolean {
  const { name } = readMediaDeviceError(error)
  return name === 'NotAllowedError' || name === 'SecurityError'
}

export function microphoneAccessErrorMessage(error: unknown): string {
  const { name } = readMediaDeviceError(error)
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return translate(
      'auto.components.settings.VoiceMicrophoneSetting.permissionDenied',
      'Microphone access is blocked. Grant it in your system settings, then try again.'
    )
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return translate(
      'auto.components.settings.VoiceMicrophoneSetting.noMicrophoneFound',
      'No microphone was found. Connect one, then try again.'
    )
  }
  return translate('emptyState.settings.microphoneOpenFailed', 'Couldn’t open the microphone')
}
