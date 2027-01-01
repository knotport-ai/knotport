import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { RhythmProfile } from '../../../../../shared/attention/rhythm-profile'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { hoursLabel, sleepEvidence, sleepLabel } from './rhythm-copy'

function Finding({
  label,
  value,
  evidence
}: {
  label: string
  value: string
  evidence: string
}): React.JSX.Element {
  return (
    <SettingsRow
      label={label}
      description={evidence}
      control={<span className="text-sm text-foreground/80 tabular-nums">{value}</span>}
    />
  )
}

/** The nights alerts may wait for. */
export function RhythmNights({ sleep }: Pick<RhythmProfile, 'sleep'>): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  return (
    <>
      <Finding
        label={t('settings.rhythm.weekdayNights', 'Nights before a weekday')}
        value={sleepLabel(sleep.weekday, locale, t)}
        evidence={sleepEvidence(sleep.weekday, t)}
      />
      <Finding
        label={t('settings.rhythm.weekendNights', 'Nights before a weekend day')}
        value={sleepLabel(sleep.weekend, locale, t)}
        evidence={sleepEvidence(sleep.weekend, t)}
      />
    </>
  )
}

/** The hours that are only shown. */
export function RhythmHours({
  focus,
  batch,
  responsive
}: Pick<RhythmProfile, 'focus' | 'batch' | 'responsive'>): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  return (
    <>
      <Finding
        label={t('settings.rhythm.focus', 'Deep in work')}
        value={hoursLabel(focus, locale, t)}
        evidence={t('settings.rhythm.focusDetail', 'You are busy here and answer the least.')}
      />
      <Finding
        label={t('settings.rhythm.batch', 'Clearing decisions')}
        value={hoursLabel(batch, locale, t)}
        evidence={t('settings.rhythm.batchDetail', 'You settle several of them in one go.')}
      />
      <Finding
        label={t('settings.rhythm.responsive', 'Quick to answer')}
        value={hoursLabel(responsive, locale, t)}
        evidence={t(
          'settings.rhythm.responsiveDetail',
          'You answer most questions within half an hour.'
        )}
      />
    </>
  )
}
