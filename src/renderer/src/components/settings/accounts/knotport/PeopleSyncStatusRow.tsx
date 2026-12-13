// Settings › Knotport account: whether this account is synced with Knotport for People, and the
// Knotport ID others add you by. Shown only with a sync service; signing in stays in the header above.
import { RefreshCw } from 'lucide-react'
import { CopyTextButton } from '@/components/clipboard/CopyTextButton'
import { usePeople } from '@/components/people/use-people'
import type { SyncConnection } from '@/components/people/people-view-model'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

function connectionLine(connection: SyncConnection, t: Translate): string {
  switch (connection) {
    case 'connected':
      return t('people.sync.connected', 'Connected')
    case 'connecting':
      return t('people.sync.connecting', 'Connecting…')
    case 'disconnected':
      return t(
        'people.sync.disconnected',
        'Not connected. Contacts and presence may be out of date.'
      )
  }
}

export function PeopleSyncStatusRow(): React.JSX.Element | null {
  const t = useTranslate()
  const { snapshot } = usePeople()
  if (snapshot.kind === 'off') {
    return null
  }
  const { connection } = snapshot
  const myHandle = snapshot.kind === 'ready' ? snapshot.myHandle : null
  return (
    <div
      data-settings-row=""
      data-people-sync-status={connection}
      className="flex flex-wrap items-center gap-3.5 py-3.5"
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-foreground">
        <RefreshCw className="size-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{t('people.sync.title', 'Synced with Knotport')}</p>
        <p className="flex items-center gap-1.5 text-xs leading-5 text-muted-foreground">
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              connection === 'connected' && 'bg-status-success',
              connection === 'connecting' && 'bg-muted-foreground/60',
              connection === 'disconnected' && 'bg-status-warning'
            )}
          />
          {connectionLine(connection, t)}
        </p>
      </div>
      {myHandle ? (
        <div className="flex items-center gap-1">
          <div className="text-right">
            <p className="font-mono text-[13px]">{myHandle}</p>
            <p className="text-2xs text-muted-foreground">
              {t('people.sync.yourId', 'Your Knotport ID')}
            </p>
          </div>
          <CopyTextButton text={myHandle} label={t('people.card.copyId', 'Copy Knotport ID')} />
        </div>
      ) : null}
    </div>
  )
}
