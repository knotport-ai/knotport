import { translate } from '@/i18n/i18n'

/**
 * Revoking deletes the device's credential here, so every surface that offers it asks once first.
 * The same wording covers a phone and another Knotport's access link.
 */
export function confirmPairedDeviceRevocation(name: string): boolean {
  return window.confirm(
    translate(
      'settings.pairing.confirmRevokeDevice',
      'Revoke {{name}}? It is disconnected at once and has to pair again to reconnect.',
      { name }
    )
  )
}
