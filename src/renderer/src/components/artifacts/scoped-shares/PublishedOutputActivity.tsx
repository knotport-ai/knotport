import { useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import type { CollaborationActivity } from '../../../../../shared/conversations/collaboration-wire'

export function PublishedOutputActivity({ refreshSignal }: { refreshSignal: number }) {
  const t = useTranslate()
  const [items, setItems] = useState<CollaborationActivity[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const api = window.api?.collaboration
  const intlLocale = useIntlLocale()
  const date = new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' })

  useEffect(() => {
    if (!api) {
      return
    }
    const current = ++generation.current
    setBusy(true)
    setFailed(false)
    void requireCollaboration(api.activity.list({ outputOnly: true }))
      .then(
        (page) => {
          if (current === generation.current) {
            setItems(page.items)
            setCursor(page.nextCursor)
          }
        },
        () => {
          if (current === generation.current) {
            setItems([])
            setCursor(null)
            setFailed(true)
          }
        }
      )
      .finally(() => {
        if (current === generation.current) {
          setBusy(false)
        }
      })
    return () => {
      generation.current += 1
    }
  }, [api, refreshSignal])

  const loadMore = async (): Promise<void> => {
    if (!api || !cursor || busy) {
      return
    }
    const current = generation.current
    setBusy(true)
    setFailed(false)
    try {
      const page = await requireCollaboration(api.activity.list({ outputOnly: true, cursor }))
      if (current === generation.current) {
        setItems((previous) => [...previous, ...page.items])
        setCursor(page.nextCursor)
      }
    } catch {
      if (current === generation.current) {
        setFailed(true)
      }
    } finally {
      if (current === generation.current) {
        setBusy(false)
      }
    }
  }

  return (
    <section aria-label={t('collaboration.shares.activity', 'Activity')} aria-busy={busy}>
      {failed ? (
        <p role="status" className="text-settings-detail text-muted-foreground">
          {t(
            'collaboration.shares.activityRetryFailed',
            'Could not load activity. Refresh to try again.'
          )}
        </p>
      ) : !busy && items.length === 0 ? (
        <p className="text-settings-detail text-muted-foreground">
          {t('collaboration.shares.activityEmpty', 'No published output yet.')}
        </p>
      ) : null}
      <ol className="space-y-1">
        {items.map((event) => {
          const result = event.result
          return (
            <li key={event.eventId} className="flex items-center gap-2.5 px-2.5 py-1">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                {result && api ? (
                  <button
                    type="button"
                    className="block max-w-full truncate rounded-sm text-settings-body font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() =>
                      void requireCollaboration(api.files.download(result)).catch(() =>
                        toast.error(
                          t(
                            'collaboration.shares.activityOpenFailed',
                            'Could not open this result.'
                          )
                        )
                      )
                    }
                  >
                    {t('collaboration.shares.postedResult', 'Posted {{name}}', {
                      name: result.name
                    })}
                  </button>
                ) : (
                  <span className="text-settings-body font-medium">
                    {t('collaboration.shares.receipt.published', 'Posted output')}
                  </span>
                )}
                <span className="text-settings-detail text-muted-foreground">
                  {event.actor.displayName}
                </span>
              </div>
              <time
                dateTime={event.occurredAt}
                className="shrink-0 text-settings-detail text-muted-foreground"
              >
                {date.format(new Date(event.occurredAt))}
              </time>
            </li>
          )
        })}
      </ol>
      {cursor ? (
        <Button variant="ghost" size="xs" disabled={busy} onClick={() => void loadMore()}>
          {t('collaboration.shares.more', 'Load more')}
        </Button>
      ) : null}
    </section>
  )
}
