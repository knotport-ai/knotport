import type React from 'react'
import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { RestartNowButton } from '@/components/maintenance/update-card/RestartNowButton'

/** A downloaded update that restarts Knotport once running work finishes. */
export function PendingRestartActions({
  onRestartNow,
  warning
}: {
  onRestartNow?: () => void
  /** What Restart now stops; the row shows it too. */
  warning: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center gap-2">
      {onRestartNow ? (
        <RestartNowButton
          size="sm"
          aria-description={warning ?? undefined}
          onRestartNow={onRestartNow}
        />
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
