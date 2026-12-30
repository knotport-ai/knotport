import { Globe, Lock, UserRound } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { KnotportSignInButton } from '../knotport-profiles/KnotportSignInProgress'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { gatewayHealthDetail, gatewayServiceName } from './gateway-service-health-copy'
import { MobileGatewayServicePlan } from './MobileGatewayServicePlan'
import type {
  GatewayServiceHealthKind,
  GatewayServiceHealthView
} from './use-gateway-service-health'
import type { GatewayServiceSwitch } from './use-gateway-service-switch'

function Benefit({ icon, children }: { icon: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 text-[13px] leading-relaxed">{children}</span>
    </li>
  )
}

/** The gateway service, start to finish: turn it on, see what is used, ask for more, turn it off. */
export function MobileGatewayServiceView({
  health,
  notice,
  serviceSwitch,
  onTurnedOn,
  onTurnOff,
  onEditCredentials,
  onBack
}: {
  health: GatewayServiceHealthView
  notice: string | null
  serviceSwitch: GatewayServiceSwitch
  onTurnedOn: () => void
  onTurnOff: () => void
  onEditCredentials: () => void
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { service, account, kind } = health
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const [refusal, setRefusal] = useState<GatewayServiceHealthKind | null>(null)
  const { working } = serviceSwitch
  const back = (
    <Button type="button" variant="outline" disabled={working} onClick={onBack}>
      {t('components.mobile.gateways.design.back', 'Back')}
    </Button>
  )

  if (service.host !== null) {
    return (
      <>
        {notice ? (
          <p className="text-xs leading-relaxed text-muted-foreground" role="status">
            {notice}
          </p>
        ) : null}
        <MobileGatewayServicePlan
          kind={kind}
          service={service}
          view={account}
          onEditCredentials={onEditCredentials}
        />
        <DialogFooter
          start={
            <Button
              type="button"
              className="-ml-3"
              variant="ghost-destructive"
              disabled={working}
              onClick={onTurnOff}
            >
              {t('components.mobile.gateways.service.turnOff', 'Turn off')}
            </Button>
          }
        >
          {!service.official ? (
            <Button type="button" variant="outline" disabled={working} onClick={onEditCredentials}>
              {t('components.mobile.gateways.service.editCredentials', 'Edit address or key')}
            </Button>
          ) : null}
          {back}
        </DialogFooter>
      </>
    )
  }

  const turnOn = async (): Promise<void> => {
    setRefusal(null)
    const reason = await serviceSwitch.turnOn()
    if (reason === null) {
      onTurnedOn()
    } else {
      setRefusal(reason)
    }
  }
  const iconClass = 'size-4'
  return (
    <>
      <ul className="space-y-2.5">
        <Benefit icon={<Globe className={iconClass} aria-hidden />}>
          {t(
            'components.mobile.gateways.service.benefitAnywhere',
            'Reach this computer from anywhere, on cellular or any Wi‑Fi. No server or router to set up.'
          )}
        </Benefit>
        <Benefit icon={<Lock className={iconClass} aria-hidden />}>
          {t(
            'components.mobile.gateways.service.benefitPrivate',
            'End-to-end encrypted. The gateway passes your data along and cannot read it.'
          )}
        </Benefit>
        <Benefit icon={<UserRound className={iconClass} aria-hidden />}>
          {t(
            'components.mobile.gateways.service.benefitFree',
            'Free to start with your Knotport account.'
          )}
        </Benefit>
      </ul>
      {refusal ? (
        <p className="text-xs leading-relaxed text-destructive" role="alert">
          {gatewayHealthDetail(refusal, gatewayServiceName(true, t), t)}
        </p>
      ) : null}
      <DialogFooter>
        {back}
        {signedIn ? (
          <Button
            type="button"
            autoFocus
            busy={working}
            busyLabel={t('components.mobile.gateways.connecting', 'Connecting…')}
            onClick={() => void turnOn()}
          >
            {t('components.mobile.gateways.service.turnOn', 'Turn on')}
          </Button>
        ) : (
          <KnotportSignInButton disabled={working} onConnected={() => void turnOn()}>
            {t('components.mobile.gateways.service.signInToTurnOn', 'Sign in to turn on')}
          </KnotportSignInButton>
        )}
      </DialogFooter>
    </>
  )
}
