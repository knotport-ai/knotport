import { Smartphone, Trash2 } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { toast } from 'sonner'
import { MobileGatewayPanel } from './MobileGatewayPanel'
import {
  refreshPairedMobileDevices,
  rememberTaskAccessDecision,
  type PairedMobileDevice
} from './paired-mobile-devices'

type HeroPairedProps = {
  devices: readonly PairedMobileDevice[]
  onPairAnother: () => void
  onRevoke: (deviceId: string) => void
  revokingDeviceIds: readonly string[]
}

export function HeroPaired({
  devices,
  onPairAnother,
  onRevoke,
  revokingDeviceIds
}: HeroPairedProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const setTaskAccess = (deviceId: string, enabled: boolean): void => {
    // The owner has now chosen for this phone, so the page stops choosing for them.
    rememberTaskAccessDecision(deviceId)
    void window.api.mobile
      .setTaskAccess({ deviceId, enabled })
      .then(({ saved }) => {
        if (!saved) {
          toast.error(
            t(
              'components.mobile.taskAccess.failed',
              'Could not change task access. Open Knotport Mobile on that phone once, then try again.'
            )
          )
        }
        return refreshPairedMobileDevices({ force: true })
      })
      .catch(() => undefined)
  }
  return (
    <div>
      <div className="mp-eyebrow-row">
        <span className="mp-eyebrow">
          {t('auto.components.mobile.MobileHero.5410d55d79', 'Knotport Mobile')}
        </span>
      </div>
      <h1 className="mp-h1">
        {devices.length === 1
          ? t('auto.components.mobile.MobileHero.051978a785', 'Your phone is paired.')
          : t('auto.components.mobile.MobileHero.d0b52871ce', 'Your phones are paired.')}
      </h1>
      <p className="mp-lead-sm">
        {t(
          'auto.components.mobile.MobileHero.266c18c105',
          'Open Knotport Mobile to pick up where you left off, or pair another device.'
        )}
      </p>
      <ul className="mp-paired-list">
        {devices.map((device) => {
          const revoking = revokingDeviceIds.includes(device.deviceId)
          return (
            <li key={device.deviceId} className="mp-paired-row">
              <div className="mp-paired-icon">
                <Smartphone className="size-4" />
              </div>
              <div className="mp-paired-main">
                <div className="mp-paired-name">{device.name}</div>
                <div className="mp-paired-meta">
                  {t('auto.components.mobile.MobileHero.94829abdb1', 'Paired')}{' '}
                  {new Date(device.pairedAt).toLocaleDateString(intlLocale)}
                </div>
              </div>
              <label
                className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
                title={t(
                  'components.mobile.taskAccess.hint',
                  'Lets this phone see this computer’s tasks, answer their decisions and start new ones.'
                )}
              >
                <input
                  type="checkbox"
                  checked={device.taskAccess === true}
                  disabled={revoking || device.lastSeenAt <= 0}
                  onChange={(event) => setTaskAccess(device.deviceId, event.target.checked)}
                />
                {t('components.mobile.taskAccess.label', 'Task access')}
              </label>
              <button
                type="button"
                className="mp-paired-revoke"
                onClick={() => onRevoke(device.deviceId)}
                disabled={revoking}
                aria-label={t('auto.components.mobile.MobileHero.34f878d04f', 'Revoke {{value0}}', {
                  value0: device.name
                })}
                title={t('auto.components.mobile.MobileHero.f9cbf4bb53', 'Revoke device')}
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="mp-flow-actions">
        <button type="button" className="mp-secondary-action" onClick={onPairAnother}>
          <Smartphone className="size-3.5" />
          {t('auto.components.mobile.MobileHero.ff48d9d520', 'Pair another device')}
        </button>
        <span />
      </div>
      <MobileGatewayPanel className="mt-5" />
    </div>
  )
}
