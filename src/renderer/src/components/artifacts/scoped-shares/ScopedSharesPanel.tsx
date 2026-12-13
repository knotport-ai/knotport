import { useEffect, useRef, useState } from 'react'
import { Bot, FileText, Folder, Link2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CollaborationShare,
  CollaborationShareReceipt,
  CollaborationInput,
  CollaborationOutput
} from '../../../../../shared/conversations/collaboration-wire'
import { ScopedShareReview } from './ScopedShareReview'

export type ScopedShareDirection = 'incoming' | 'outgoing'
export type ScopedShareAction = 'accept' | 'decline' | 'revoke'

export type ScopedSharesPanelApi = {
  list: (input: CollaborationInput<'shares.list'>) => Promise<CollaborationOutput<'shares.list'>>
  decide: (
    action: ScopedShareAction,
    input: CollaborationInput<'shares.accept'>
  ) => Promise<CollaborationShare>
  receipts: (
    input: CollaborationInput<'shares.receipts'>
  ) => Promise<CollaborationOutput<'shares.receipts'>>
  openResult?: (result: NonNullable<CollaborationShareReceipt['result']>) => Promise<void>
}

const kindIcon = { bot: Bot, workspace: Folder, artifact: FileText }

export function ScopedSharesPanel({
  api,
  direction,
  refreshSignal
}: {
  api: ScopedSharesPanelApi
  direction: ScopedShareDirection
  refreshSignal: number
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<CollaborationShare[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const loadGeneration = useRef(0)
  const opened = items.find((item) => item.shareId === openId)

  useEffect(() => {
    const generation = ++loadGeneration.current
    setBusy(true)
    setFailed(false)
    void api
      .list({ direction })
      .then(
        (reply) => {
          if (generation === loadGeneration.current) {
            setItems(reply.items)
            setCursor(reply.nextCursor)
          }
        },
        () => {
          if (generation === loadGeneration.current) {
            setItems([])
            setCursor(null)
            setFailed(true)
          }
        }
      )
      .finally(() => {
        if (generation === loadGeneration.current) {
          setBusy(false)
        }
      })
    return () => {
      loadGeneration.current += 1
    }
  }, [api, direction, refreshSignal])

  const loadMore = async (): Promise<void> => {
    if (!cursor || busy) {
      return
    }
    const generation = loadGeneration.current
    setBusy(true)
    try {
      const reply = await api.list({ direction, cursor })
      if (generation === loadGeneration.current) {
        setItems((previous) => [
          ...previous,
          ...reply.items.filter((item) => !previous.some((known) => known.shareId === item.shareId))
        ])
        setCursor(reply.nextCursor)
      }
    } catch {
      if (generation === loadGeneration.current) {
        setFailed(true)
      }
    } finally {
      if (generation === loadGeneration.current) {
        setBusy(false)
      }
    }
  }

  const terms = query.trim().toLocaleLowerCase()
  const visible = items.filter((item) =>
    [item.targetLabel, item.issuer.displayName, item.recipientDisplayName].some((value) =>
      value?.toLocaleLowerCase().includes(terms)
    )
  )

  return (
    <section
      className="compact-type-scale space-y-3"
      aria-label={t('collaboration.shares.label', 'Scoped shares')}
    >
      <Input
        className="max-w-sm"
        density="compact"
        aria-label={t('collaboration.shares.search', 'Search shares')}
        placeholder={t('collaboration.shares.search', 'Search shares')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {failed ? (
        <p role="status" className="text-settings-detail text-muted-foreground">
          {t('collaboration.shares.loadFailed', 'Could not load shares. Refresh to try again.')}
        </p>
      ) : !busy && visible.length === 0 ? (
        <p className="text-settings-detail text-muted-foreground">
          {terms
            ? t('collaboration.shares.noMatches', 'No matching shares.')
            : t('collaboration.shares.empty', 'No shares yet.')}
        </p>
      ) : null}
      <ul className="space-y-1" aria-busy={busy}>
        {visible.map((share) => {
          const Icon = kindIcon[share.targetKind]
          const person =
            direction === 'incoming' ? share.issuer.displayName : share.recipientDisplayName
          return (
            <li key={share.shareId}>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => setOpenId(share.shareId)}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-settings-body font-medium">
                    {share.targetLabel}
                  </span>
                  <span className="block truncate text-settings-detail text-muted-foreground">
                    {person}
                  </span>
                </span>
                <ShareStatus share={share} />
                <Link2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
      {cursor ? (
        <Button variant="ghost" size="xs" disabled={busy} onClick={() => void loadMore()}>
          {t('collaboration.shares.more', 'Load more')}
        </Button>
      ) : null}
      {opened ? (
        <ScopedShareReview
          key={`${opened.shareId}:${opened.version}`}
          share={opened}
          direction={direction}
          api={api}
          onClose={() => setOpenId(null)}
          onDecided={(share) =>
            setItems((previous) =>
              previous.map((item) => (item.shareId === share.shareId ? share : item))
            )
          }
        />
      ) : null}
    </section>
  )
}

function ShareStatus({ share }: { share: CollaborationShare }): React.JSX.Element {
  const t = useTranslate()
  switch (share.state) {
    case 'pending':
      return (
        <StatusBadge tone="warning">{t('collaboration.shares.pending', 'Pending')}</StatusBadge>
      )
    case 'declined':
      return <StatusBadge>{t('collaboration.shares.declined', 'Declined')}</StatusBadge>
    case 'expired':
      return <StatusBadge>{t('collaboration.shares.expired', 'Expired')}</StatusBadge>
    case 'revoked':
      return <StatusBadge>{t('collaboration.shares.revoked', 'Revoked')}</StatusBadge>
    case 'accepted':
      return share.hostOnline === false ? (
        <StatusBadge tone="warning">
          {t('collaboration.shares.offline', 'Host offline')}
        </StatusBadge>
      ) : (
        <StatusBadge tone="success">{t('collaboration.shares.accepted', 'Accepted')}</StatusBadge>
      )
  }
}
