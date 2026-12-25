import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'

const KB = 1024
const MB = 1024 * KB

// Intl formatter caches key on option identity, so these must be module constants.
const WHOLE: Intl.NumberFormatOptions = { maximumFractionDigits: 0 }
const ONE_DECIMAL: Intl.NumberFormatOptions = { minimumFractionDigits: 1, maximumFractionDigits: 1 }

export type UpdateDownloadProgress = {
  percent: number
  transferred?: number
  total?: number
  bytesPerSecond?: number
}

const positive = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** "35 / 266 MB", in KB below a megabyte; null while the size is unknown. */
export function formatDownloadedSize(
  transferred: number | undefined,
  total: number | undefined,
  t: Translate,
  locale?: string
): string | null {
  if (!positive(total)) {
    return null
  }
  // From 1000 KB on, megabytes keep the label short and never read "1,023 KB".
  const megabytes = total >= 1000 * KB
  const scale = megabytes ? MB : KB
  const digits = total / scale < 10 ? ONE_DECIMAL : WHOLE
  const format = (bytes: number): string => uiNumberFormat(digits, locale).format(bytes / scale)
  const values = {
    transferred: format(Math.min(Math.max(transferred ?? 0, 0), total)),
    total: format(total)
  }
  return megabytes
    ? t('auto.components.UpdateCard.downloadedMegabytes', '{{transferred}} / {{total}} MB', values)
    : t('auto.components.UpdateCard.downloadedKilobytes', '{{transferred}} / {{total}} KB', values)
}

/** "410 KB/s" below a megabyte per second, "1.2 MB/s" from there; null when unknown or stalled. */
export function formatDownloadSpeed(
  bytesPerSecond: number | undefined,
  t: Translate,
  locale?: string
): string | null {
  if (!positive(bytesPerSecond)) {
    return null
  }
  if (bytesPerSecond >= 1000 * KB) {
    const value = bytesPerSecond / MB
    const speed = uiNumberFormat(value < 100 ? ONE_DECIMAL : WHOLE, locale).format(value)
    return t('auto.components.UpdateCard.speedMegabytes', '{{speed}} MB/s', { speed })
  }
  const value = bytesPerSecond / KB
  const speed = uiNumberFormat(value < 10 ? ONE_DECIMAL : WHOLE, locale).format(value)
  return t('auto.components.UpdateCard.speedKilobytes', '{{speed}} KB/s', { speed })
}

/** The progress line's parts, e.g. "Downloading… 13%", "35 / 266 MB" and "410 KB/s". */
export function updateDownloadProgressParts(
  progress: UpdateDownloadProgress,
  t: Translate,
  locale?: string
): string[] {
  const percent = Math.max(0, Math.min(100, Math.round(progress.percent)))
  return [
    t('auto.components.UpdateCard.downloadingPercent', 'Downloading… {{percent}}%', { percent }),
    formatDownloadedSize(progress.transferred, progress.total, t, locale),
    formatDownloadSpeed(progress.bytesPerSecond, t, locale)
  ].filter((part): part is string => part !== null)
}
