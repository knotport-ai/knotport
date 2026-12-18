import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isClaudeLiveSessionWaiting } from '../../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'

export function ClaudeUsageHistory({
  provider
}: {
  provider: ProviderRateLimits
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const metadata = provider.usageMetadata
  if (
    provider.provider !== 'claude' ||
    metadata?.ownerNotSetUp ||
    metadata?.unverifiableOwner ||
    !(
      isClaudeLiveSessionWaiting(provider) ||
      (provider.status === 'ok' && metadata?.source === 'live-session')
    )
  ) {
    return null
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
  return (
    <div className="space-y-1.5 px-2 pt-1 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
      {(['session', 'weekly'] as const).map((kind) => {
        const reading = metadata?.claudeLastReading?.[kind]
        if (provider[kind] || !reading || reading.resetsAt === null) {
          return null
        }
        return (
          <div key={kind}>
            <div className="font-medium text-foreground">
              {kind === 'session'
                ? t('claudeUsage.previousSession', 'Last 5-hour reading · {{percent}} used', {
                    percent: percent.format(reading.usedPercent / 100)
                  })
                : t('claudeUsage.previousWeek', 'Last weekly reading · {{percent}} used', {
                    percent: percent.format(reading.usedPercent / 100)
                  })}
            </div>
            <div>
              {t('claudeUsage.observed', 'Observed {{time}}', {
                time: date.format(reading.observedAt)
              })}
            </div>
            <div>
              {t('claudeUsage.reset', 'Reset {{time}}', { time: date.format(reading.resetsAt) })}
            </div>
          </div>
        )
      })}
      <p>
        {t(
          'claudeUsage.guidance',
          'Live Claude sessions report usage. Refresh only checks saved readings.'
        )}
      </p>
    </div>
  )
}
