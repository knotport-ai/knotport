import { useState } from 'react'
import { Info } from 'lucide-react'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { SwitchedAccount } from './use-cloud-account-switch-hint'

export function CloudAccountSwitchHint({
  switched,
  agent,
  onWake
}: {
  switched: SwitchedAccount
  /** What has to be opened once under the new account. */
  agent: string
  /** Absent where Knotport has nothing to wake, as for Claude's own connectors. */
  onWake?: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [waking, setWaking] = useState(false)
  const account =
    switched.label ?? t('settings.connections.switched.otherAccount', 'another account')
  return (
    <div data-settings-row="" className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="min-w-0 flex-1 basis-60 text-sm text-badge-neutral wrap-anywhere">
        {t(
          'settings.connections.switched.note',
          'You switched to {{account}}. Cloud connectors follow the account: open {{agent}} once to wake them, or share the accounts on this computer through Knotport instead.',
          { account, agent }
        )}
      </p>
      <span className="flex items-center gap-1">
        <Button type="button" variant="ghost-muted" size="xs" onClick={switched.dismiss}>
          {t('settings.connections.switched.dismiss', 'Dismiss')}
        </Button>
        {onWake ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={waking}
            onClick={() => {
              setWaking(true)
              void onWake()
                .then(switched.dismiss)
                .catch(() => undefined)
                .finally(() => setWaking(false))
            }}
          >
            <BusyButtonLabel busy={waking}>
              {t('settings.connections.switched.wake', 'Wake now')}
            </BusyButtonLabel>
          </Button>
        ) : null}
      </span>
    </div>
  )
}
