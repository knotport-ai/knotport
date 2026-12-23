import { SettingsTextAction } from '../../form-controls/SettingsTextAction'
import { useTranslate } from '@/i18n/use-translate'

export function BrowserUseComputerUseNotice({
  onOpenComputerUse
}: {
  onOpenComputerUse: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-sm font-medium">
            {t(
              'auto.components.settings.BrowserUseComputerUseNotice.333984cf90',
              'Use an existing browser session'
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.BrowserUseComputerUseNotice.79209b37b9',
              'If cookie import is not the right fit, Computer Use can control local apps and may use existing logged-in browser sessions where applicable. Install the Knotport Computer Use skill; macOS also requires privacy permissions.'
            )}
          </p>
        </div>
        <SettingsTextAction onClick={onOpenComputerUse}>
          {t(
            'auto.components.settings.BrowserUseComputerUseNotice.9895ed44de',
            'Open computer use'
          )}
        </SettingsTextAction>
      </div>
    </div>
  )
}
