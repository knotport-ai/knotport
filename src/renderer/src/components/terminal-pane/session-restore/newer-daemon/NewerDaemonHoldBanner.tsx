import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { makePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import { PaneTopWarningBanner } from '../../appearance/pane-top-banner/PaneTopWarningBanner'
import {
  dismissHeldPaneBanner,
  reopenHeldTerminals,
  useNewerDaemonHold
} from './newer-daemon-hold-state'

/** Shown on a restored pane held back because a newer Knotport build's daemon may still run it. */
export function NewerDaemonHoldBanner({
  tabId,
  leafId
}: {
  tabId: string
  leafId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const paneKey = makePaneKey(tabId, leafId)
  const hold = useNewerDaemonHold(paneKey)
  if (!hold) {
    return null
  }
  const reopening = hold.phase === 'reopening'
  const failed = hold.phase === 'failed'
  return (
    <PaneTopWarningBanner
      title={
        failed
          ? t('terminal.newerDaemonBanner.failedTitle', "Couldn't reopen this terminal")
          : t(
              'terminal.newerDaemonBanner.title',
              'This terminal was opened in a newer version of Knotport'
            )
      }
      body={
        !failed && hold.resumable
          ? t(
              'terminal.newerDaemonBanner.resumableBody',
              'Reopen it here to keep working. Your agent session will resume.'
            )
          : undefined
      }
      primaryAction={
        <Button
          type="button"
          variant="outline"
          size="xs"
          busy={reopening}
          busyLabel={t('terminal.newerDaemonBanner.reopening', 'Reopening…')}
          onClick={() => void reopenHeldTerminals(paneKey)}
        >
          {failed
            ? t('terminal.newerDaemonBanner.tryAgain', 'Try again')
            : t('terminal.newerDaemonBanner.reopenTerminal', 'Reopen {{count}} terminals', {
                count: hold.heldCount,
                defaultValue_one: 'Reopen terminal'
              })}
        </Button>
      }
      onDismiss={reopening ? undefined : () => dismissHeldPaneBanner(paneKey)}
    />
  )
}
