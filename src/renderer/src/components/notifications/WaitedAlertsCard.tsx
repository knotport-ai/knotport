import { useEffect, useState } from 'react'
import { Moon } from '@/components/icons/motion-line-icons'
import { Card } from '@/components/ui/card'
import { NoticeCloseButton } from '@/components/ui/notice-close-button'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import {
  ATTENTION_CATEGORIES,
  type AttentionCategory
} from '../../../../shared/attention/attention-settings'
import type {
  AttentionCardView,
  WaitingAlertView
} from '../../../../shared/attention/attention-view'

const CLOCK = { hour: 'numeric', minute: '2-digit' } satisfies Intl.DateTimeFormatOptions

function groupLabel(category: AttentionCategory, t: Translate): string {
  switch (category) {
    case 'questions':
      return t('notifications.waited.questions', 'Questions for you')
    case 'approvals':
      return t('notifications.waited.approvals', 'Waiting for your approval')
    case 'people':
      return t('notifications.waited.people', 'Messages')
    case 'briefings':
      return t('notifications.waited.briefings', 'Briefings')
    case 'problems':
      return t('notifications.waited.problems', 'Did not finish')
    case 'updates':
      return t('notifications.waited.updates', 'Other news')
  }
}

function Alert({ alert }: { alert: WaitingAlertView }): React.JSX.Element {
  const locale = useIntlLocale()
  const { id, title, detail, heldAt, opens } = alert
  const line = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm">{title}</span>
        {detail ? (
          <span className="block truncate text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </span>
      <time
        dateTime={new Date(heldAt).toISOString()}
        className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums"
      >
        {uiDateTimeFormat(CLOCK, locale).format(heldAt)}
      </time>
    </>
  )
  return (
    <li>
      {opens ? (
        <button
          type="button"
          onClick={() => void window.api.attention.open(id)}
          className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-md px-2 py-1 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {line}
        </button>
      ) : (
        <div className="flex items-start gap-3 py-1">{line}</div>
      )}
    </li>
  )
}

export function WaitedAlertsCardBody({
  card,
  onClose
}: {
  card: AttentionCardView
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const groups = ATTENTION_CATEGORIES.map((category) => ({
    category,
    alerts: card.alerts.filter((alert) => alert.category === category)
  })).filter(({ alerts }) => alerts.length > 0)
  return (
    <Card
      size="notice"
      className="relative"
      role="complementary"
      aria-live="polite"
      aria-labelledby="waited-alerts-heading"
    >
      <NoticeCloseButton label={t('notifications.waited.close', 'Dismiss')} onClick={onClose} />
      <div className="flex flex-col gap-3 p-3.5">
        <div className="space-y-0.5">
          <h3 id="waited-alerts-heading" className="flex items-center gap-2 text-sm font-semibold">
            <Moon className="size-4 text-muted-foreground" />
            {card.reason === 'do_not_disturb'
              ? t('notifications.waited.afterQuiet', 'While Do Not Disturb was on')
              : t('notifications.waited.afterAway', 'While you were away')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t('notifications.waited.count', '{{count}} alerts waited for you.', {
              count: card.alerts.length,
              defaultValue_one: '{{count}} alert waited for you.'
            })}
          </p>
        </div>
        <div className="-mx-2 max-h-72 space-y-3 overflow-y-auto px-2 scrollbar-sleek">
          {groups.map(({ category, alerts }) => (
            <section key={category} aria-label={groupLabel(category, t)}>
              <h4 className="text-xs font-medium text-muted-foreground">
                {groupLabel(category, t)}
              </h4>
              <ul>
                {alerts.map((alert) => (
                  <Alert key={alert.id} alert={alert} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Card>
  )
}

/** Everything that waited, once, until the owner closes it or has dealt with all of it. */
export function WaitedAlertsCard(): React.JSX.Element | null {
  const [card, setCard] = useState<AttentionCardView | null>(null)
  useEffect(() => {
    let latest = 0
    const read = (): void => {
      const asked = ++latest
      void window.api.attention
        .card()
        .then((next) => {
          if (asked === latest) {
            setCard(next)
          }
        })
        // The card is asked for again with the next change; what waited stays in the store.
        .catch(() => undefined)
    }
    read()
    const stop = window.api.attention.onChanged(read)
    return () => {
      latest = Number.POSITIVE_INFINITY
      stop()
    }
  }, [])
  if (!card) {
    return null
  }
  return (
    <WaitedAlertsCardBody
      card={card}
      onClose={() => {
        setCard(null)
        void window.api.attention.closeCard(card.wakes)
      }}
    />
  )
}
