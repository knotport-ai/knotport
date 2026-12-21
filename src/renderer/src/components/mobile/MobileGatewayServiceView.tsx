import { Globe, Lock, Sparkles } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import {
  KNOTPORT_GATEWAY_SERVICE,
  gatewayServiceOrigin
} from '../../../../shared/gateway/gateway-service-address'
import { KnotportSignInButton } from '../knotport-profiles/KnotportSignInProgress'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Input } from '../ui/input'
import { MobileGatewayServicePlan } from './MobileGatewayServicePlan'
import { gatewayServiceStateLabel, useGatewayService } from './use-gateway-service'
import { useGatewayServiceAccount } from './use-gateway-service-account'

export type GatewayServiceChange = 'on' | 'off'

function Benefit({ icon, children }: { icon: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        {icon}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-relaxed">{children}</span>
    </li>
  )
}

/**
 * The gateway service, start to finish: turn it on with the signed-in account, see the plan and what
 * is used, upgrade, turn it off. A service at another address is the less common path, kept behind a link.
 */
export function MobileGatewayServiceView({
  onBack,
  onChanged
}: {
  onBack: () => void
  onChanged: (change: GatewayServiceChange) => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const service = useGatewayService()
  const updateSettings = useAppStore((s) => s.updateSettings)
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const savedAddress = service.host !== null && !service.official ? service.host : null
  const [addressMode, setAddressMode] = useState(savedAddress !== null)
  const [entry, setEntry] = useState(savedAddress ?? '')
  const [invalid, setInvalid] = useState(false)
  const [working, setWorking] = useState(false)
  const account = useGatewayServiceAccount(service.usable)
  const on = service.host !== null

  const store = async (value: string | null, change: GatewayServiceChange): Promise<void> => {
    setWorking(true)
    try {
      await updateSettings({ mobileGatewayServiceUrl: value })
      onChanged(change)
    } finally {
      setWorking(false)
    }
  }
  const turnOn = (): void => void store(KNOTPORT_GATEWAY_SERVICE, 'on')
  const back = (
    <Button type="button" variant="outline" disabled={working} onClick={onBack}>
      {t('components.mobile.gateways.design.back', 'Back')}
    </Button>
  )

  if (on && !addressMode) {
    return (
      <div className="space-y-3">
        <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 rounded-full bg-status-dot-neutral',
              (service.state === 'connected' || service.state === 'ready') &&
                'bg-status-dot-success',
              (service.state === 'connecting' || service.state === 'sign-in') &&
                'bg-status-dot-warning'
            )}
          />
          {service.state === 'ready'
            ? t(
                'components.mobile.gateways.service.readyDetail',
                'On. It connects when a paired phone needs it.'
              )
            : gatewayServiceStateLabel(service.state, t)}
        </p>
        <MobileGatewayServicePlan view={account} />
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={working}
            onClick={() => void store(null, 'off')}
          >
            {t('components.mobile.gateways.service.turnOff', 'Turn off')}
          </Button>
          {back}
        </DialogFooter>
      </div>
    )
  }

  if (addressMode) {
    return (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          const origin = gatewayServiceOrigin(entry)
          if (origin === null) {
            setInvalid(true)
            return
          }
          void store(origin, 'on')
        }}
      >
        <div className="space-y-1.5">
          <label className="text-sm font-medium" htmlFor={fieldId}>
            {t('components.mobile.gateways.service.address', 'Service address')}
          </label>
          <Input
            id={fieldId}
            value={entry}
            autoFocus
            disabled={working}
            onChange={(event) => {
              setEntry(event.target.value)
              setInvalid(false)
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-invalid={invalid}
            placeholder={t('components.mobile.gateways.hostExample', 'gateway.example.com')}
          />
          {invalid ? (
            <p className="text-sm text-destructive" role="alert">
              {t(
                'components.mobile.gateways.service.addressInvalid',
                'Enter the address your gateway service provider gave you, such as gateway.example.com.'
              )}
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'components.mobile.gateways.service.addressHint',
                'For a gateway service your organization runs. It signs you in with your Knotport account.'
              )}
            </p>
          )}
        </div>
        <DialogFooter>
          {savedAddress !== null ? (
            <Button
              type="button"
              variant="ghost"
              className="mr-auto text-destructive hover:text-destructive"
              disabled={working}
              onClick={() => void store(null, 'off')}
            >
              {t('components.mobile.gateways.service.turnOff', 'Turn off')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="link-muted"
              size="inlineText"
              className="mr-auto"
              disabled={working}
              onClick={() => setAddressMode(false)}
            >
              {t('components.mobile.gateways.service.useKnotport', 'Use Knotport Gateway instead')}
            </Button>
          )}
          {back}
          <Button type="submit" disabled={working || !entry.trim()}>
            {savedAddress !== null
              ? t('components.mobile.gateways.service.save', 'Save')
              : t('components.mobile.gateways.design.connect', 'Connect')}
          </Button>
        </DialogFooter>
      </form>
    )
  }

  return (
    <div className="space-y-4">
      <ul className="space-y-2.5">
        <Benefit icon={<Globe className="size-3.5" aria-hidden />}>
          {t(
            'components.mobile.gateways.service.benefitAnywhere',
            'Reach this computer from anywhere, on cellular or any Wi‑Fi. No server or router to set up.'
          )}
        </Benefit>
        <Benefit icon={<Lock className="size-3.5" aria-hidden />}>
          {t(
            'components.mobile.gateways.service.benefitPrivate',
            'End-to-end encrypted. The gateway passes your data along and cannot read it.'
          )}
        </Benefit>
        <Benefit icon={<Sparkles className="size-3.5" aria-hidden />}>
          {t(
            'components.mobile.gateways.service.benefitFree',
            'Free to start with your Knotport account. Upgrade later for more data and larger files.'
          )}
        </Benefit>
      </ul>
      <DialogFooter>
        <Button
          type="button"
          variant="link-muted"
          size="inlineText"
          className="mr-auto"
          disabled={working}
          onClick={() => setAddressMode(true)}
        >
          {t('components.mobile.gateways.service.useAddress', 'Use another service address')}
        </Button>
        {back}
        {signedIn ? (
          <Button type="button" autoFocus disabled={working} onClick={turnOn}>
            {t('components.mobile.gateways.service.turnOn', 'Turn on')}
          </Button>
        ) : (
          <KnotportSignInButton disabled={working} onConnected={turnOn}>
            {t('components.mobile.gateways.service.signInToTurnOn', 'Sign in to turn on')}
          </KnotportSignInButton>
        )}
      </DialogFooter>
    </div>
  )
}
