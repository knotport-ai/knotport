import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { NumberField, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting
} from '../host-scope/use-host-setting'
import { usePickedSettingsHostName } from '../host-scope/setting-scope-label'
import { getLocalExecutionHostLabel } from '../../../../../shared/execution-host/execution-host'
import {
  getNestedWorkerDepthDescription,
  getNestedWorkerDepthTitle
} from './nested-worker-depth-copy'
import { getWorkersPerAgentDescription, getWorkersPerAgentTitle } from './workers-per-agent-copy'
import {
  getWorkerAutoReleaseDescription,
  getWorkerAutoReleaseTitle
} from './worker-auto-release-copy'
import {
  getCoordinatorApprovalsDescription,
  getCoordinatorApprovalsTitle
} from './coordinator-approvals-copy'
import { useTranslate } from '../../../i18n/use-translate'

type OrchestrationHostWorkerSettingsProps = {
  hostScope: SettingsHostScope
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

/** A coordinator's own host enforces these, so the rows read and write the host Settings shows. */
export function OrchestrationHostWorkerSettings({
  hostScope,
  settings,
  updateSettings
}: OrchestrationHostWorkerSettingsProps): React.JSX.Element {
  const t = useTranslate()
  const hostLabel = usePickedSettingsHostName() ?? getLocalExecutionHostLabel()
  const host = {
    owner: hostScope.target,
    available: hostScope.available,
    localSettings: settings,
    updateLocalSettings: updateSettings,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  }
  const depth = useHostSetting({ ...host, settingKey: 'nestedWorkerMaxDepth' })
  const perAgent = useHostSetting({ ...host, settingKey: 'maxConcurrentWorkersPerAgent' })
  const adaptive = useHostSetting({ ...host, settingKey: 'adaptiveWorkerConcurrency' })
  const maximum = useHostSetting({ ...host, settingKey: 'maxConcurrentWorkers' })
  const autoRelease = useHostSetting({
    ...host,
    settingKey: 'orchestrationWorkerAutoReleaseEnabled'
  })
  const approvals = useHostSetting({
    ...host,
    settingKey: 'orchestrationCoordinatorApprovalsEnabled'
  })
  const updateNote = getHostSettingUnsupportedNote(hostLabel, t)
  const loadFailedNote = t(
    'components.settings.hostScope.loadFailed',
    'Could not load settings for this host.'
  )
  const note = (state: string): string | undefined =>
    state === 'error' || !hostScope.available
      ? loadFailedNote
      : state === 'unsupported' || state === 'read-only'
        ? updateNote
        : undefined
  const depthState = depth.readOnly ? 'read-only' : depth.setting.state
  const perAgentState = perAgent.readOnly ? 'read-only' : perAgent.setting.state
  const adaptiveState = adaptive.readOnly ? 'read-only' : adaptive.setting.state
  const adaptiveLabel = t('settings.orchestration.adaptive', 'Adaptive concurrency governor')
  const maxState = maximum.readOnly ? 'read-only' : maximum.setting.state
  const autoReleaseState = autoRelease.readOnly ? 'read-only' : autoRelease.setting.state
  const approvalsState = approvals.readOnly ? 'read-only' : approvals.setting.state
  return (
    <>
      <NumberField
        label={getNestedWorkerDepthTitle(t)}
        description={note(depthState) ?? getNestedWorkerDepthDescription(t)}
        value={'value' in depth.setting ? depth.setting.value : undefined}
        min={1}
        integer
        disabled={depthState !== 'ready' || !hostScope.available}
        onChange={(nestedWorkerMaxDepth) => void depth.update(nestedWorkerMaxDepth)}
      />
      <NumberField
        label={getWorkersPerAgentTitle(t)}
        description={note(perAgentState) ?? getWorkersPerAgentDescription(t)}
        value={'value' in perAgent.setting ? perAgent.setting.value : undefined}
        min={1}
        integer
        disabled={perAgentState !== 'ready' || !hostScope.available}
        onChange={(maxConcurrentWorkersPerAgent) =>
          void perAgent.update(maxConcurrentWorkersPerAgent)
        }
      />
      <NumberField
        label={t('settings.orchestration.hostLimit', 'Workers per host')}
        description={
          note(maxState) ??
          t(
            'settings.orchestration.hostLimitHelp',
            'Limit workers across all accounts. Clear to use the host’s automatic limit.'
          )
        }
        value={'value' in maximum.setting ? maximum.setting.value || undefined : undefined}
        min={1}
        max={256}
        integer
        clearOnZero
        placeholder={t('settings.orchestration.automatic', 'Automatic')}
        onClear={() => void maximum.update(0)}
        disabled={maxState !== 'ready' || !hostScope.available}
        onChange={(value) => void maximum.update(value)}
      />
      <SettingsSwitchRow
        label={adaptiveLabel}
        ariaLabel={adaptiveLabel}
        description={
          note(adaptiveState) ??
          t(
            'settings.orchestration.adaptiveHelp',
            'Experimental. Adjust worker slots to system load, memory, temperature and power. Turn off to restore the fixed limit.'
          )
        }
        checked={'value' in adaptive.setting && adaptive.setting.value}
        disabled={adaptiveState !== 'ready' || !hostScope.available}
        onChange={() => {
          if ('value' in adaptive.setting) {
            void adaptive.update(!adaptive.setting.value)
          }
        }}
      />
      <SettingsSwitchRow
        label={getWorkerAutoReleaseTitle(t)}
        description={note(autoReleaseState) ?? getWorkerAutoReleaseDescription(t)}
        checked={'value' in autoRelease.setting && autoRelease.setting.value}
        ariaLabel={getWorkerAutoReleaseTitle(t)}
        disabled={autoReleaseState !== 'ready' || !hostScope.available}
        onChange={() => {
          if ('value' in autoRelease.setting) {
            void autoRelease.update(!autoRelease.setting.value)
          }
        }}
      />
      <SettingsSwitchRow
        label={getCoordinatorApprovalsTitle(t)}
        description={note(approvalsState) ?? getCoordinatorApprovalsDescription(t, hostLabel)}
        checked={'value' in approvals.setting && approvals.setting.value}
        ariaLabel={getCoordinatorApprovalsTitle(t)}
        disabled={approvalsState !== 'ready' || !hostScope.available}
        onChange={() => {
          if ('value' in approvals.setting) {
            void approvals.update(!approvals.setting.value)
          }
        }}
      />
    </>
  )
}
