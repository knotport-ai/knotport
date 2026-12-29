import { Trash2 } from 'lucide-react'
import { Button } from '../../../ui/button'
import { NoticeSlot } from '../../../ui/notice-slot'
import { SwapLabel } from '../../../ui/swap-label'
import { EmptyStateRetryButton } from '../../../ui/EmptyState'
import { SkeletonText } from '../../../ui/skeleton'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  refreshPairedMobileDevices,
  type PairedMobileDevice
} from '../../../mobile/paired-mobile-devices'
import { toast } from 'sonner'
import { LegacyEncryptionNotice } from '../../legacy-encryption-notice'
import { confirmPairedDeviceRevocation } from '../../../mobile/pairing/confirm-paired-device-revocation'
import { usePairedPhonesFailureToast } from '../../../mobile/pairing/use-paired-phones-failure-toast'

type MobilePairedDevicesSectionProps = {
  devices: readonly PairedMobileDevice[]
  loading?: boolean
  loadError?: boolean
  retrying?: boolean
  onRetry?: () => void
  hasQrCode: boolean
  onRevokeDevice: (deviceId: string) => void
}

export function MobilePairedDevicesSection({
  devices,
  loading = false,
  loadError = false,
  retrying = false,
  onRetry,
  hasQrCode,
  onRevokeDevice
}: MobilePairedDevicesSectionProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  // With phones on screen they stay, and a toast says the list could not be read again.
  usePairedPhonesFailureToast(loadError, devices)
  const noDevices = {
    scan: t(
      'auto.components.settings.MobilePane.1592afcc7a',
      'No devices paired yet. Scan the QR code with the Knotport mobile app.'
    ),
    none: t('auto.components.settings.MobilePane.1b1b70279a', 'No devices paired yet.')
  }
  const noDevicesShown = hasQrCode ? 'scan' : 'none'
  // The empty sentence drawn as bars, in the box its label keeps for either sentence.
  const noDevicesPlaceholder = (
    <SwapLabel
      active={noDevicesShown}
      options={{
        scan: <SkeletonText>{noDevices.scan}</SkeletonText>,
        none: <SkeletonText>{noDevices.none}</SkeletonText>
      }}
    />
  )
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">
        {t('auto.components.settings.MobilePane.5f539ff331', 'Paired devices')}
      </h3>
      {loading && devices.length === 0 ? (
        // The empty sentence's own box, so whatever the answer brings lands in its place.
        <p
          className="text-muted-foreground text-sm"
          role="status"
          aria-busy="true"
          aria-label={t('emptyState.mobile.loadingPairedPhones', 'Loading paired phones')}
        >
          {noDevicesPlaceholder}
        </p>
      ) : loadError && devices.length === 0 ? (
        // In the same box: an unseen copy of the placeholder holds its height.
        <div className="grid">
          <p aria-hidden className="invisible col-start-1 row-start-1 text-sm">
            {noDevicesPlaceholder}
          </p>
          {/* Try again follows the sentence and wraps with it, so the line is never taller than the
              placeholder's; top-aligned, it stays within the sentence's own line height. */}
          <div className="text-muted-foreground col-start-1 row-start-1 self-center text-sm">
            <span role="status">
              {t('emptyState.mobile.pairedPhonesFailed', 'Couldn’t load paired phones')}
            </span>
            {onRetry ? (
              <EmptyStateRetryButton
                variant="link-quiet"
                size="inlineText"
                busy={retrying}
                onClick={onRetry}
                className="ml-2 align-top"
              />
            ) : null}
          </div>
        </div>
      ) : devices.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          <SwapLabel active={noDevicesShown} options={noDevices} />
        </p>
      ) : (
        <div className="divide-y divide-settings-divider border-t border-settings-divider">
          {devices.map((device) => (
            <div key={device.deviceId} className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <div className="text-sm font-medium">{device.name}</div>
                <div className="text-muted-foreground text-xs">
                  {t('auto.components.settings.MobilePane.254a6d09e4', 'Paired')}
                  {new Date(device.pairedAt).toLocaleDateString(intlLocale)}
                </div>
                {device.canApproveOwnerBotExecution || device.ownerBotExecution ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      const enabled = !device.ownerBotExecution
                      if (
                        enabled &&
                        !window.confirm(
                          t(
                            'settings.pairing.confirmOwnerBotExecution',
                            'Allow this device to run your Bots with your permissions on this computer?'
                          )
                        )
                      ) {
                        return
                      }
                      const error = () =>
                        toast.error(
                          t(
                            'settings.pairing.ownerBotExecutionUnavailable',
                            'Could not change owner Bot access.'
                          )
                        )
                      void window.api.mobile
                        .setOwnerBotExecution({ deviceId: device.deviceId, enabled })
                        .then(({ saved }) => {
                          if (!saved) {
                            error()
                          }
                          return refreshPairedMobileDevices({ force: true })
                        })
                        .catch(error)
                    }}
                  >
                    {device.ownerBotExecution
                      ? t('settings.pairing.revokeOwnerBotExecution', 'Remove owner Bot access')
                      : t('settings.pairing.approveOwnerBotExecution', 'Allow owner Bot access')}
                  </Button>
                ) : null}
                {device.usesLegacyEncryption ? (
                  <LegacyEncryptionNotice
                    message={t(
                      'auto.components.settings.MobilePane.legacyEncryption',
                      'Uses older encryption. Update the Knotport app on this device.'
                    )}
                  />
                ) : device.olderPairingMethod ? (
                  <div className="text-muted-foreground text-xs">
                    {t(
                      'auto.components.settings.MobilePane.olderPairingMethod',
                      'Uses an older pairing method. Update the Knotport app on this phone.'
                    )}
                  </div>
                ) : null}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (confirmPairedDeviceRevocation(device.name)) {
                    onRevokeDevice(device.deviceId)
                  }
                }}
                className="text-destructive hover:text-destructive"
                aria-label={t('auto.components.mobile.MobileHero.34f878d04f', 'Revoke {{value0}}', {
                  value0: device.name
                })}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <NoticeSlot open={devices.length > 0}>
        <p className="text-muted-foreground pt-3 text-xs">
          {t(
            'auto.components.settings.MobilePane.3939fd062c',
            'Revoking a device disconnects it immediately.'
          )}
        </p>
      </NoticeSlot>
    </div>
  )
}
