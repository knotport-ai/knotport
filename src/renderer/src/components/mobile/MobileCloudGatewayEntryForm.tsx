import { useId } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Input } from '../ui/input'
import type { RunGatewayAction } from './MobileCloudGatewayManager'

/** Adds one of the person's own gateways, by the link code it printed or by its address. */
export function MobileCloudGatewayEntryForm({
  kind,
  entry,
  onEntryChange,
  busy,
  error,
  activateNew,
  labels,
  run,
  onBack
}: {
  kind: 'code' | 'address'
  entry: string
  onEntryChange: (entry: string) => void
  busy: boolean
  error: string | null
  activateNew: boolean
  labels: { connecting: string; addressLabel: string; addressFailed: string; addedNote: string }
  run: RunGatewayAction
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || !entry.trim()) {
          return
        }
        if (kind === 'code') {
          void run(
            { action: 'join', code: entry.trim(), activate: activateNew },
            t(
              'components.mobile.gateways.joinFailed',
              'Could not link to the cloud gateway. A code works once and for 10 minutes; get a new one and try again.'
            ),
            { routeChanged: activateNew, message: labels.addedNote }
          )
        } else {
          void run({ action: 'public', enabled: true, address: entry.trim() }, labels.addressFailed)
        }
      }}
    >
      <div className="space-y-1.5">
        <label className="text-sm font-medium" htmlFor={fieldId}>
          {kind === 'code'
            ? t('components.mobile.gateways.code', 'Link code')
            : labels.addressLabel}
        </label>
        <Input
          id={fieldId}
          value={entry}
          autoFocus
          disabled={busy}
          onChange={(event) => onEntryChange(event.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          placeholder={
            kind === 'code'
              ? t('components.mobile.gateways.codeExample', 'knotport-gateway-link:…')
              : t('components.mobile.gateways.hostExample', 'gateway.example.com')
          }
        />
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onBack}>
          {t('components.mobile.gateways.design.back', 'Back')}
        </Button>
        <Button type="submit" disabled={busy || !entry.trim()}>
          {busy
            ? labels.connecting
            : kind === 'address' || activateNew
              ? t('components.mobile.gateways.design.connect', 'Connect')
              : t('components.mobile.gateways.management.saveGateway', 'Save gateway')}
        </Button>
      </DialogFooter>
    </form>
  )
}
