import type { PrepaidAccountBalance } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { formatCurrencyAmount } from '../../../../../shared/agent-usage/display/currency-format'
import { formatPrepaidBalanceEntry } from '../../../../../shared/agent-usage/display/prepaid-balance-format'
import { useTranslate } from '@/i18n/use-translate'

export function PrepaidBalanceDetails({
  balance,
  textClass = 'text-foreground',
  mutedClass = 'text-muted-foreground',
  faintClass = 'text-muted-foreground/80',
  compact = false
}: {
  balance: PrepaidAccountBalance
  textClass?: string
  mutedClass?: string
  faintClass?: string
  compact?: boolean
}): React.JSX.Element {
  const t = useTranslate()

  if (balance.entries.length === 0) {
    return (
      <div className="space-y-1">
        <div className={`font-medium ${textClass}`}>
          {t('auto.components.status.bar.prepaidBalance.balanceTitle', 'Balance')}
        </div>
        <div className={mutedClass}>
          {balance.available
            ? t('auto.components.status.bar.prepaidBalance.noBalanceEntries', 'No balance reported')
            : t(
                'auto.components.status.bar.prepaidBalance.insufficientBalance',
                'Insufficient balance for API calls'
              )}
        </div>
      </div>
    )
  }

  return (
    <div className={compact ? 'space-y-1' : 'space-y-2.5'}>
      {balance.entries.map((entry) => (
        <div key={entry.currencyCode} className="space-y-0.5">
          <div
            className={`flex items-baseline justify-between gap-2 ${compact ? 'min-h-7 py-1' : ''}`}
          >
            <span className={`font-semibold ${textClass}`}>
              {balance.entries.length > 1
                ? t(
                    'auto.components.status.bar.prepaidBalance.currencyBalance',
                    'Balance ({{currency}})',
                    { currency: entry.currencyCode }
                  )
                : t('auto.components.status.bar.prepaidBalance.balanceTitle', 'Balance')}
            </span>
            <span
              className={`${compact ? 'min-w-0 wrap-anywhere text-right' : 'shrink-0'} font-semibold tabular-nums ${textClass}`}
            >
              {formatPrepaidBalanceEntry(entry)}
            </span>
          </div>
          <div
            className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums ${mutedClass}`}
          >
            <span>
              {t('auto.components.status.bar.prepaidBalance.toppedUp', 'Topped up {{amount}}', {
                amount: formatCurrencyAmount(entry.toppedUp, entry.currencyCode)
              })}
            </span>
            <span>
              {t('auto.components.status.bar.prepaidBalance.granted', 'Granted {{amount}}', {
                amount: formatCurrencyAmount(entry.granted, entry.currencyCode)
              })}
            </span>
          </div>
        </div>
      ))}
      {!balance.available ? (
        <div className={faintClass}>
          {t(
            'auto.components.status.bar.prepaidBalance.insufficientBalance',
            'Insufficient balance for API calls'
          )}
        </div>
      ) : null}
    </div>
  )
}
