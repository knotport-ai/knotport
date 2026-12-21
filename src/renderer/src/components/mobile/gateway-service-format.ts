import type { Translate } from '@/i18n/use-translate'
import type { GatewayServicePlan } from '../../../../shared/gateway/gateway-service-account'

const GIB = 1024 ** 3
const MIB = 1024 ** 2

/** Bytes as people read them: GB from one upward, MB below, with at most one decimal. */
export function formatDataSize(bytes: number, locale: string): string {
  const gigabytes = bytes >= GIB
  const value = bytes / (gigabytes ? GIB : MIB)
  const digits = value >= 100 || Number.isInteger(value) ? 0 : 1
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)
  return `${number} ${gigabytes ? 'GB' : 'MB'}`
}

/** One line that says what a plan gives. */
export function planSummary(plan: GatewayServicePlan, locale: string, t: Translate): string {
  return t(
    'components.mobile.gateways.service.planSummary',
    '{{data}} a month · files up to {{file}} · {{count}} computers',
    {
      data: formatDataSize(plan.monthlyBytes, locale),
      file: formatDataSize(plan.maxFileBytes, locale),
      count: plan.maxComputers
    }
  )
}
