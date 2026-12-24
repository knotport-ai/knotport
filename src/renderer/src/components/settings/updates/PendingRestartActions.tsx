import type React from 'react'
import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useUpdateRestartWarning } from '@/app-shell/updates/public-update-restart'

/** A downloaded update that restarts Knotport once running work finishes. */
export function PendingRestartActions({
  onRestartNow
}: {
  onRestartNow?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const warning = useUpdateRestartWarning(onRestartNow !== undefined)
  return (
    <div className="flex items-center gap-2">
      {onRestartNow ? (
        <Button
          type="button"
          size="sm"
          title={warning ?? undefined}
          aria-description={warning ?? undefined}
          onClick={onRestartNow}
        >
          {t('updates.teamRequired.restartNow', 'Restart now')}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void window.api.updater.cancelPublicUpdateRestart?.().catch(console.error)}
      >
        {t('updates.publicMac.cancelRestart', 'Cancel restart')}
      </Button>
    </div>
  )
}
