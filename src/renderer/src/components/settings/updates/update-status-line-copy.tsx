import type React from 'react'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'
import { NumericPhrase } from '../../ui/numeric-text'
import { formatUpdateDelayDate } from './update-delay-copy'
import type { UpdateStatusLine } from './update-status-row-model'

// Intl formatter caches key on option identity, so this must be a module constant.
const PERCENT_FORMAT: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 0 }

/** Full and narrow copy for one line; the narrow form shows when the card is under 20rem and never drops a version. */
type LineCopy = { full: React.ReactNode; narrow?: string; tone?: 'destructive'; wraps?: boolean }

export function lineCopy(
  line: UpdateStatusLine,
  t: Translate,
  intlLocale: string,
  installsWhenLeaving: boolean
): LineCopy | null {
  const percent = (value: number): string =>
    uiNumberFormat(PERCENT_FORMAT, intlLocale).format(Math.round(value) / 100)
  switch (line.kind) {
    case 'none':
      return null
    case 'checking':
      return { full: t('settings.about.status.checking', 'Checking…') }
    case 'up-to-date':
      return { full: t('settings.about.status.upToDate', 'Up to date') }
    case 'release-not-ready':
      return { full: t('updates.releaseNotReady.title', 'No update yet') }
    case 'held':
      return {
        full: t('settings.about.status.heldUntil', '{{version}} on hold until {{date}}', {
          version: line.version,
          date: formatUpdateDelayDate(line.availableAt, intlLocale)
        }),
        // Short enough to sit beside Notes on the 256px card; the full status stays readable to
        // screen readers.
        narrow: t('settings.about.status.heldNarrow', '{{version}} held · {{date}}', {
          version: line.version,
          date: formatUpdateDelayDate(line.availableAt, intlLocale, true)
        })
      }
    case 'held-ready':
    case 'available':
      return {
        full: t('settings.about.status.available', '{{version}} available', {
          version: line.version
        })
      }
    case 'unsupported-system':
      return { full: t('settings.about.status.latestForMac', 'Latest for this Mac') }
    case 'downloading':
      return {
        full: (
          <NumericPhrase
            sentence={(number) =>
              t('settings.about.status.downloadingPercent', 'Downloading {{percent}}', {
                percent: number
              })
            }
            value={percent(line.percent)}
            reserve={percent(100)}
          />
        )
      }
    case 'ready': {
      const ready = t('settings.about.status.ready', '{{version}} ready', { version: line.version })
      return installsWhenLeaving
        ? {
            full: t(
              'settings.about.status.readyInstallsWhenLeaving',
              '{{version}} ready. Installs automatically when you quit or restart',
              { version: line.version }
            ),
            narrow: ready,
            wraps: true
          }
        : { full: ready }
    }
    case 'installing':
      return {
        full: t('settings.about.status.installing', 'Installing {{version}}…', {
          version: line.version
        })
      }
    case 'install-on-quit':
      return { full: t('settings.about.status.installOnQuit', 'Quit to install') }
    case 'install-blocked':
      return {
        full: t('settings.about.status.installBlocked', 'Install blocked'),
        // "Install blocked" plus its Details link would cut the status on the 256px card.
        narrow: t('settings.about.status.blocked', 'Blocked'),
        tone: 'destructive'
      }
    case 'failed':
      return {
        full:
          line.phase === 'update'
            ? t('settings.about.status.updateFailed', 'Update failed')
            : t('settings.about.status.checkFailed', 'Check failed'),
        narrow: t('settings.about.status.failed', 'Failed'),
        tone: 'destructive'
      }
  }
}
