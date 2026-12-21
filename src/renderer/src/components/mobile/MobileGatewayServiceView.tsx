import { Globe, Lock, Sparkles } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import {
  KNOTPORT_GATEWAY_SERVICE,
  isValidGatewayOperatorKey,
  parseGatewayOrigin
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
 * is used, upgrade, turn it off. A self-hosted service at another address uses its operator's `kgk_`
 * key and never receives the user's Knotport Cloud session token.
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
  const keyFieldId = useId()
  const service = useGatewayService()
  const updateSettings = useAppStore((s) => s.updateSettings)
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const savedAddress = service.host !== null && !service.official ? service.host : null
  const [addressMode, setAddressMode] = useState(false)
  const [entry, setEntry] = useState(savedAddress ?? '')
  const [gatewayKey, setGatewayKey] = useState('')
  const [hasStoredKey, setHasStoredKey] = useState(false)
  const [validationError, setValidationError] = useState<'address' | 'key' | null>(null)
  const [working, setWorking] = useState(false)
  const account = useGatewayServiceAccount(service.usable)
  const on = service.host !== null

  useEffect(() => {
    if (!addressMode || savedAddress === null) {
      return
    }
    let active = true
    void window.api.mobile
      .hasGatewayServiceKey?.()
      .then((status) => {
        if (active) {
          setHasStoredKey(status.hasKey)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [addressMode, savedAddress])

  const store = async (
    value: string | null,
    change: GatewayServiceChange,
    nextKey?: string | null
  ): Promise<void> => {
    setWorking(true)
    try {
      if (nextKey !== undefined) {
        const keyResult = await window.api.mobile.setGatewayServiceKey?.({ key: nextKey })
        if (nextKey !== null && keyResult && !keyResult.saved) {
          setValidationError('key')
          return
        }
      }
      await updateSettings({ mobileGatewayServiceUrl: value })
      setAddressMode(false)
      setGatewayKey('')
      onChanged(change)
    } finally {
      setWorking(false)
    }
  }
  const turnOn = (): void => void store(KNOTPORT_GATEWAY_SERVICE, 'on', null)
  const back = (
    <Button type="button" variant="outline" disabled={working} onClick={onBack}>
      {t('components.mobile.gateways.design.back', 'Back')}
    </Button>
  )

  if (on && !addressMode) {
    return (
      <div className="space-y-3">
        <p className="inline-flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              'mt-1.5 size-1.5 shrink-0 rounded-full bg-status-dot-neutral',
              (service.state === 'connected' || service.state === 'ready') &&
                'bg-status-dot-success',
              (service.state === 'connecting' || service.state === 'sign-in') &&
                'bg-status-dot-warning'
            )}
          />
          <span>
            {service.state === 'ready'
              ? t(
                  'components.mobile.gateways.service.readyDetail',
                  'On. Connects when needed. Phones paired before turning this on stay on the same network until paired again.'
                )
              : gatewayServiceStateLabel(service.state, t)}
          </span>
        </p>
        <MobileGatewayServicePlan
          view={account}
          onEditCredentials={
            !service.official
              ? () => {
                  setEntry(savedAddress ?? '')
                  setValidationError(null)
                  setAddressMode(true)
                }
              : undefined
          }
        />
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={working}
            onClick={() => void store(null, 'off', null)}
          >
            {t('components.mobile.gateways.service.turnOff', 'Turn off')}
          </Button>
          {!service.official ? (
            <Button
              type="button"
              variant="outline"
              disabled={working}
              onClick={() => {
                setEntry(savedAddress ?? '')
                setValidationError(null)
                setAddressMode(true)
              }}
            >
              {t('components.mobile.gateways.service.editCredentials', 'Edit address or key')}
            </Button>
          ) : null}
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
          const origin = parseGatewayOrigin(entry)
          if (origin === null) {
            setValidationError('address')
            return
          }
          const trimmedKey = gatewayKey.trim()
          const keepingStoredKey =
            savedAddress !== null &&
            hasStoredKey &&
            trimmedKey === '' &&
            entry.trim() === savedAddress
          if (!keepingStoredKey && !isValidGatewayOperatorKey(trimmedKey)) {
            setValidationError('key')
            return
          }
          void store(origin, 'on', keepingStoredKey ? undefined : trimmedKey)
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
              setValidationError(null)
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-invalid={validationError === 'address'}
            placeholder={t('components.mobile.gateways.hostExample', 'gateway.example.com')}
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium" htmlFor={keyFieldId}>
            {t('components.mobile.gateways.service.gatewayKey', 'Gateway key')}
          </label>
          <Input
            id={keyFieldId}
            type="password"
            value={gatewayKey}
            disabled={working}
            onChange={(event) => {
              setGatewayKey(event.target.value)
              setValidationError(null)
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-invalid={validationError === 'key'}
            placeholder={
              savedAddress !== null && hasStoredKey
                ? t(
                    'components.mobile.gateways.service.gatewayKeySavedPlaceholder',
                    'Saved — enter a new kgk_… key to replace'
                  )
                : t('components.mobile.gateways.service.gatewayKeyPlaceholder', 'kgk_…')
            }
          />
          {validationError === 'address' ? (
            <p className="text-sm text-destructive" role="alert">
              {t(
                'components.mobile.gateways.service.addressInvalid',
                'Enter the address your gateway service provider gave you, such as gateway.example.com.'
              )}
            </p>
          ) : validationError === 'key' ? (
            <p className="text-sm text-destructive" role="alert">
              {t(
                'components.mobile.gateways.service.gatewayKeyInvalid',
                'Enter the operator gateway key (kgk_…) for this service. Your Knotport account token is never sent to custom gateways.'
              )}
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'components.mobile.gateways.service.addressHint',
                'For a self-hosted gateway service. Authenticate with an operator gateway key (kgk_…); your Knotport account token is never sent to it.'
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
              onClick={() => void store(null, 'off', null)}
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
              onClick={() => {
                setValidationError(null)
                setAddressMode(false)
              }}
            >
              {t('components.mobile.gateways.service.useKnotport', 'Use Knotport Gateway instead')}
            </Button>
          )}
          {savedAddress !== null ? (
            <Button
              type="button"
              variant="outline"
              disabled={working}
              onClick={() => {
                setValidationError(null)
                setAddressMode(false)
              }}
            >
              {t('components.mobile.gateways.design.back', 'Back')}
            </Button>
          ) : (
            back
          )}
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
            'Free to start with your Knotport account. Upgrade later for more data and more computers.'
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
          onClick={() => {
            setValidationError(null)
            setAddressMode(true)
          }}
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
