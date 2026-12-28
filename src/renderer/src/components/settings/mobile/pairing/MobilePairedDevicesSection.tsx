import { Trash2 } from 'lucide-react'
import { Button } from '../../../ui/button'
import { NoticeSlot } from '../../../ui/notice-slot'
import { SwapLabel } from '../../../ui/swap-label'
import { EmptyState } from '../../../ui/EmptyState'
import { Skeleton } from '../../../ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  refreshPairedMobileDevices,
  type PairedMobileDevice
} from '../../../mobile/paired-mobile-devices'
import { toast } from 'sonner'
import { LegacyEncryptionNotice } from '../../legacy-encryption-notice'
import { confirmPairedDeviceRevocation } from '../../../mobile/pairing/confirm-paired-device-revocation'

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
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">
        {t('auto.components.settings.MobilePane.5f539ff331', 'Paired devices')}
      </h3>
      {loading && devices.length === 0 ? (
        <div
          className="space-y-2 py-1"
          role="status"
          aria-busy="true"
          aria-label={t('emptyState.mobile.loadingPairedPhones', 'Loading paired phones')}
        >
          <Skeleton shape="panel" className="h-10 w-full" />
        </div>
      ) : loadError && devices.length === 0 ? (
        <EmptyState
          size="card"
          kind="failed"
          picture={<DuotoneAlertTriangle size={22} />}
          title={t('emptyState.mobile.pairedPhonesFailed', 'Couldn’t load paired phones')}
          primaryAction={
            onRetry
              ? {
                  label: t('emptyState.retry', 'Try again'),
                  retry: true,
                  busy: retrying,
                  onClick: onRetry
                }
              : undefined
          }
        />
      ) : devices.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          <SwapLabel
            active={hasQrCode ? 'scan' : 'none'}
            options={{
              scan: t(
                'auto.components.settings.MobilePane.1592afcc7a',
                'No devices paired yet. Scan the QR code with the Knotport mobile app.'
              ),
              none: t('auto.components.settings.MobilePane.1b1b70279a', 'No devices paired yet.')
            }}
          />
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
