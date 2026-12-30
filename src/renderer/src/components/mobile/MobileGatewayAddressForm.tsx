import { useId, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Input } from '../ui/input'
import type { GatewayActionError, RunGatewayAction } from './mobile-gateway-status'

/** Enters or changes the address of a gateway that takes computers without a code. */
export function MobileGatewayAddressForm({
  initialAddress,
  busy,
  error,
  connect,
  addressFailed,
  run,
  onUseCode,
  onBack
}: {
  initialAddress: string
  busy: boolean
  error: GatewayActionError | null
  /** False while a linked gateway is in use: the address is only saved for later. */
  connect: boolean
  addressFailed: string
  run: RunGatewayAction
  onUseCode: () => void
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const [entry, setEntry] = useState(initialAddress)
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && entry.trim()) {
          void run(
            { action: 'public', enabled: connect, address: entry.trim() },
            addressFailed,
            connect ? undefined : { routeChanged: false }
          )
        }
      }}
    >
      <div className="space-y-1.5">
        <label className="text-[13px] font-medium" htmlFor={fieldId}>
          {t('components.mobile.gateways.address', 'Gateway address')}
        </label>
        <Input
          id={fieldId}
          value={entry}
          autoFocus
          disabled={busy}
          onChange={(event) => setEntry(event.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-invalid={error !== null}
          placeholder={t('components.mobile.gateways.hostExample', 'gateway.example.com')}
        />
        {error ? (
          <div className="flex flex-wrap items-baseline gap-x-2 text-xs leading-relaxed">
            <p className="text-destructive" role="alert">
              {error.text}
            </p>
            {error.needsCode ? (
              <Button type="button" variant="link-quiet" size="inlineText" onClick={onUseCode}>
                {t('components.mobile.gateways.setup.existing', 'Use a link code')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onBack}>
          {t('components.mobile.gateways.design.back', 'Back')}
        </Button>
        <Button
          type="submit"
          disabled={!entry.trim()}
          busy={busy}
          busyLabel={t('components.mobile.gateways.connecting', 'Connecting…')}
        >
          {connect
            ? t('components.mobile.gateways.design.connect', 'Connect')
            : t('components.mobile.gateways.service.save', 'Save')}
        </Button>
      </DialogFooter>
    </form>
  )
}
