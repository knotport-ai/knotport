import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { isUsageReadingLimited } from '../../../../../shared/bots/provider-health'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { limitDeadlines } from './usage-limit-status'
import { useResetCountdownClock } from './useResetCountdownClock'

export function UsageLimitHint({
  providers,
  recentSwitch,
  onOpen
}: {
  providers: ProviderRateLimits[]
  recentSwitch?: { from: string; at: number }
  onOpen: () => void
}) {
  const t = useTranslate()
  const now = useResetCountdownClock(providers.flatMap(limitDeadlines))
  const limited = providers.filter((p) => isUsageReadingLimited(p, now))
  const key = limited
    .map((p) =>
      [
        p.provider,
        p.liveLimit?.until,
        p.provider === recentSwitch?.from ? recentSwitch.at : null
      ].join(':')
    )
    .join(',')
  const [visible, setVisible] = useState(key)
  useEffect(() => {
    setVisible(key)
    if (!key) {
      return
    }
    const timer = window.setTimeout(() => setVisible(''), 6000)
    return () => window.clearTimeout(timer)
  }, [key])
  if (!key || visible !== key) {
    return null
  }
  const label =
    limited.length > 1 && limited.length === providers.length
      ? t('statusBar.limit.all', 'All providers at limit')
      : t('statusBar.limit.reached', '{{agent}} at limit', {
          agent: limited.map((p) => getProviderDisplayName(p.provider)).join(', ')
        })
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground"
    >
      {label} ·{' '}
      <button
        type="button"
        className="hover:text-foreground hover:underline"
        onClick={() => {
          setVisible('')
          onOpen()
        }}
      >
        {t('statusBar.limit.view', 'View usage')}
      </button>
    </span>
  )
}
