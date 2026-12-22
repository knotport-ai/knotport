import { useEffect, useId, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  isValidGatewayOperatorKey,
  parseGatewayOrigin
} from '../../../../shared/gateway/gateway-service-address'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Input } from '../ui/input'
import type { GatewayServiceSwitch } from './use-gateway-service-switch'

/**
 * A self-hosted service's address and its operator's `kgk_` key. The person's Knotport account session
 * is never sent to it.
 */
export function MobileGatewayServiceKeyForm({
  savedAddress,
  serviceSwitch,
  onSaved,
  onBack
}: {
  /** The service being changed, or null to add one. */
  savedAddress: string | null
  serviceSwitch: GatewayServiceSwitch
  onSaved: () => void
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const addressId = useId()
  const keyId = useId()
  const [address, setAddress] = useState(savedAddress ?? '')
  const [key, setKey] = useState('')
  const [hasStoredKey, setHasStoredKey] = useState(false)
  const [invalid, setInvalid] = useState<'address' | 'key' | null>(null)
  const { working, save } = serviceSwitch

  useEffect(() => {
    if (savedAddress === null) {
      return
    }
    let active = true
    void window.api.mobile
      .hasGatewayServiceKey?.()
      .then((status) => active && setHasStoredKey(status.hasKey))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [savedAddress])

  const submit = async (): Promise<void> => {
    const origin = parseGatewayOrigin(address)
    if (origin === null) {
      setInvalid('address')
      return
    }
    const entered = key.trim()
    const keepsKey = hasStoredKey && entered === '' && address.trim() === savedAddress
    if (!keepsKey && !isValidGatewayOperatorKey(entered)) {
      setInvalid('key')
      return
    }
    if (await save(origin, keepsKey ? undefined : entered)) {
      onSaved()
    } else {
      setInvalid('key')
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="space-y-1.5">
        <label className="text-[13px] font-medium" htmlFor={addressId}>
          {t('components.mobile.gateways.service.address', 'Service address')}
        </label>
        <Input
          id={addressId}
          value={address}
          autoFocus
          disabled={working}
          onChange={(event) => {
            setAddress(event.target.value)
            setInvalid(null)
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-invalid={invalid === 'address'}
          placeholder={t('components.mobile.gateways.hostExample', 'gateway.example.com')}
        />
      </div>
      <div className="space-y-1.5">
        <label className="text-[13px] font-medium" htmlFor={keyId}>
          {t('components.mobile.gateways.service.gatewayKey', 'Gateway key')}
        </label>
        <Input
          id={keyId}
          type="password"
          value={key}
          disabled={working}
          onChange={(event) => {
            setKey(event.target.value)
            setInvalid(null)
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-invalid={invalid === 'key'}
          placeholder={
            hasStoredKey
              ? t(
                  'components.mobile.gateways.service.gatewayKeySavedPlaceholder',
                  'Saved — enter a new kgk_… key to replace'
                )
              : t('components.mobile.gateways.service.gatewayKeyPlaceholder', 'kgk_…')
          }
        />
        {invalid === null ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'components.mobile.gateways.service.addressHint',
              'For a self-hosted gateway service. Authenticate with an operator gateway key (kgk_…); your Knotport account token is never sent to it.'
            )}
          </p>
        ) : (
          <p className="text-xs leading-relaxed text-destructive" role="alert">
            {invalid === 'address'
              ? t(
                  'components.mobile.gateways.service.addressInvalid',
                  'Enter the address your gateway service provider gave you, such as gateway.example.com.'
                )
              : t(
                  'components.mobile.gateways.service.gatewayKeyInvalid',
                  'Enter the operator gateway key (kgk_…) for this service. Your Knotport account token is never sent to custom gateways.'
                )}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={working} onClick={onBack}>
          {t('components.mobile.gateways.design.back', 'Back')}
        </Button>
        <Button type="submit" disabled={working || !address.trim()}>
          {savedAddress !== null
            ? t('components.mobile.gateways.service.save', 'Save')
            : t('components.mobile.gateways.design.connect', 'Connect')}
        </Button>
      </DialogFooter>
    </form>
  )
}
