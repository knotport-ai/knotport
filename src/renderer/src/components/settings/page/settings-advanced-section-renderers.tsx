import { lazy, Suspense } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { AdvancedPane } from '../advanced/AdvancedPane'
import { ExperimentalPane } from '../advanced/ExperimentalPane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getSettingsHostServerName, type SettingsRenderContext } from './settings-render-context'

const DevToolsPane = import.meta.env.DEV
  ? lazy(() =>
      import('../advanced/DevToolsPane').then((module) => ({ default: module.DevToolsPane }))
    )
  : null

export function renderAdvancedSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="advanced"
      title={t('auto.components.settings.Settings.1c87f8d024', 'Advanced')}
      description={
        serverName === null
          ? t(
              'auto.components.settings.Settings.499c1cd7f9',
              'Troubleshoot connection and compatibility issues.'
            )
          : t(
              'components.settings.advanced.localOnlyNotice',
              'Low-level compatibility settings for troubleshooting. These settings are saved on this computer, not on {{host}}.',
              { host: serverName }
            )
      }
      searchEntries={navigation.getSectionSearchEntries('advanced')}
    >
      {view.isSectionMounted('advanced') ? (
        <AdvancedPane settings={model.settings} updateSettings={model.updateSettings} />
      ) : null}
    </SettingsSection>
  ) : null
}

export function renderDevSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  return model.showDesktopOnlySettings && import.meta.env.DEV ? (
    <SettingsSection
      id="dev"
      title={t('auto.components.settings.Settings.3eac6fb97f', 'Dev tools')}
      description={t(
        'auto.components.settings.Settings.devDescription',
        'Test how the app displays different states.'
      )}
      searchEntries={navigation.getSectionSearchEntries('dev')}
    >
      {DevToolsPane && view.isSectionMounted('dev') ? (
        <Suspense
          fallback={
            // The pane's two groups, at their own heights.
            <div className="space-y-7">
              <Skeleton shape="panel" style={{ height: 375 }} />
              <Skeleton shape="panel" style={{ height: 95 }} />
            </div>
          }
        >
          <DevToolsPane />
        </Suspense>
      ) : null}
    </SettingsSection>
  ) : null
}

export function renderExperimentalSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="experimental"
      title={t('auto.components.settings.Settings.8b017f2506', 'Experimental')}
      description={t(
        'auto.components.settings.Settings.075341c763',
        'Try features that are still in development.'
      )}
      searchEntries={navigation.getSectionSearchEntries('experimental')}
      // Option-click unlocks hidden staff controls for this session, matching Updates.
      onTitleClick={(event) => {
        if (event.altKey) {
          model.setHiddenExperimentalUnlocked((previous) => !previous)
        }
      }}
    >
      {view.isSectionMounted('experimental') ? (
        <ExperimentalPane
          settings={model.settings}
          updateSettings={model.updateSettings}
          updateSettingsOrThrow={model.updateSettingsOrThrow}
          hostScope={model.settingsHostScope}
          hiddenExperimentalUnlocked={model.hiddenExperimentalUnlocked}
          optInOnlyExperimentRows={model.optInOnlyExperimentRows}
        />
      ) : null}
    </SettingsSection>
  )
}
