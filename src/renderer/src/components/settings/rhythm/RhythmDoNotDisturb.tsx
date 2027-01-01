import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { DO_NOT_DISTURB_MS } from '../../../../../shared/attention/attention-settings'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { clockLabel } from './rhythm-copy'

/** Quiet the owner asks for by hand. It works whatever was learned, and with holding off. */
export function RhythmDoNotDisturb({
  until,
  onChange
}: {
  until: number | null
  onChange: (until: number | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const now = useNow(15_000)
  const on = until !== null && now < until
  return (
    <SettingsRow
      label={t('settings.rhythm.doNotDisturb', 'Do Not Disturb')}
      description={
        on
          ? t(
              'settings.rhythm.doNotDisturbOn',
              'On until {{time}}. Alerts wait and arrive as one card then.',
              { time: clockLabel(until, locale) }
            )
          : t(
              'settings.rhythm.doNotDisturbOff',
              'Alerts wait and arrive as one card when it ends. An alert with a deadline still comes an hour before it.'
            )
      }
      control={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange(on ? null : Date.now() + DO_NOT_DISTURB_MS)}
        >
          {on
            ? t('settings.rhythm.doNotDisturbEnd', 'Turn off')
            : t('settings.rhythm.doNotDisturbStart', 'For 2 hours')}
        </Button>
      }
    />
  )
}
