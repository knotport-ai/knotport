import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { SearchableSetting } from '../../settings/section-layout/SearchableSetting'
import { getExperimentalSearchEntry } from '../../settings/advanced/experimental-search'

export function ActivityCenterExperimentalSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const title = t(
    'auto.components.settings.ExperimentalPane.activityCenter.title',
    'Activity Center'
  )

  const description = t(
    'auto.components.settings.ExperimentalPane.activityCenter.description',
    'Unified inbox on the app rail for agents and bots that need your attention.'
  )
  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={getExperimentalSearchEntry().activityCenter.keywords}
      className="space-y-3 py-3"
      id="experimental-activity-center"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 shrink space-y-0.5">
          <Label>{title}</Label>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Switch
          checked={settings.experimentalActivityCenter === true}
          aria-label={t(
            'auto.components.settings.ExperimentalPane.activityCenter.toggleLabel',
            'Toggle Activity Center'
          )}
          onCheckedChange={(checked) =>
            void updateSettings({ experimentalActivityCenter: checked })
          }
        />
      </div>
    </SearchableSetting>
  )
}
