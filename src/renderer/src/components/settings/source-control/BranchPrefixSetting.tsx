import { useEffect, useId, useRef, useState } from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { SwapLabel } from '../../ui/swap-label'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsSegmentedControl } from '../form-controls/SettingsSegmentedControl'
import { BranchPrefixFeedback } from './BranchPrefixFeedback'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting,
  useSettingsHostLabel
} from '../host-scope/use-host-setting'
import { useTranslate } from '@/i18n/use-translate'

/** With no local Git repo to read, the global config names this computer's user. */
function useGlobalGitUsername(enabled: boolean): string {
  const [username, setUsername] = useState('')
  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    window.api.repos
      .getGlobalGitUsername()
      .then((value) => {
        if (!cancelled) {
          setUsername(value)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [enabled])
  return username
}

/** The host that creates a workspace names its branch, so the prefix is read and written on that host. */
export function BranchPrefixSetting({
  hostScope,
  settings,
  updateSettings,
  displayedGitUsername
}: {
  hostScope: SettingsHostScope
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
  /** This computer's Git username; a server resolves its own at create time. */
  displayedGitUsername: string
}): React.JSX.Element {
  const t = useTranslate()
  const inputId = useId()
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const hostArgs = {
    owner: hostScope.target,
    localSettings: settings,
    updateLocalSettings: updateSettings,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  }
  const strategy = useHostSetting({ ...hostArgs, settingKey: 'branchPrefix' })
  const custom = useHostSetting({ ...hostArgs, settingKey: 'branchPrefixCustom' })
  const branchPrefix = strategy.setting.state === 'ready' ? strategy.setting.value : null
  const savedCustom = custom.setting.state === 'ready' ? custom.setting.value : ''
  const ready =
    hostScope.available && strategy.setting.state === 'ready' && custom.setting.state === 'ready'
  const unsupported =
    strategy.setting.state === 'unsupported' || custom.setting.state === 'unsupported'
  const onServer = hostScope.target.kind === 'environment'

  // Local drafts preserve caret/fast typing through async writes; adopt external reloads but ignore delayed echoes of our own edits.
  const [customPrefixDraft, setCustomPrefixDraft] = useState(savedCustom)
  const lastCommittedPrefixRef = useRef(savedCustom)
  useEffect(() => {
    if (savedCustom !== lastCommittedPrefixRef.current) {
      lastCommittedPrefixRef.current = savedCustom
      setCustomPrefixDraft(savedCustom)
    }
  }, [savedCustom])
  const usesGitUsername = branchPrefix === 'git-username'
  const globalGitUsername = useGlobalGitUsername(
    usesGitUsername && !onServer && !displayedGitUsername
  )
  const localGitUsername = displayedGitUsername || globalGitUsername
  // "Set username" switches to Custom; focus the field once it renders.
  const customInputRef = useRef<HTMLInputElement>(null)
  const focusCustomRef = useRef(false)
  useEffect(() => {
    if (branchPrefix === 'custom' && focusCustomRef.current) {
      focusCustomRef.current = false
      customInputRef.current?.focus()
    }
  }, [branchPrefix])

  return (
    <SearchableSetting
      title={t('auto.components.settings.GitPane.7826f35f63', 'Branch prefix')}
      description={t(
        'auto.components.settings.GitPane.1ffaadf0a0',
        'Prefix added to branch names when creating worktrees.'
      )}
      keywords={['branch naming', 'git username', 'custom']}
      className="space-y-2"
    >
      <div className="space-y-0.5">
        <Label htmlFor={inputId}>
          {t('auto.components.settings.GitPane.7826f35f63', 'Branch prefix')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {unsupported
            ? getHostSettingUnsupportedNote(hostLabel, t)
            : t(
                'auto.components.settings.GitPane.1ec5c91e1d',
                'Choose whether branch names use your Git username, a custom prefix, or no prefix.'
              )}
        </p>
      </div>
      {/* One row at the S1 control height: the choice, then its value or preview inline. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SettingsSegmentedControl
          value={branchPrefix ?? 'git-username'}
          onChange={(option) => void strategy.update(option)}
          ariaLabel={t('auto.components.settings.GitPane.7826f35f63', 'Branch prefix')}
          options={[
            {
              value: 'git-username',
              label: t('auto.components.settings.GitPane.d12c81a103', 'Git username'),
              disabled: !ready
            },
            {
              value: 'custom',
              label: t('auto.components.settings.GitPane.1f32ba27a6', 'Custom'),
              disabled: !ready
            },
            {
              value: 'none',
              label: t('auto.components.settings.GitPane.3d172725cc', 'None'),
              disabled: !ready
            }
          ]}
        />
        {/* Each choice's value has its place kept, so picking one doesn't move the settings below. */}
        <SwapLabel
          active={branchPrefix ?? 'none'}
          className="max-w-full items-center"
          options={{
            'git-username': onServer ? (
              <span className="text-xs text-muted-foreground">
                {t(
                  'components.settings.git.branchPrefixHostGitUsername',
                  'Git username on {{host}}',
                  {
                    host: hostLabel
                  }
                )}
              </span>
            ) : localGitUsername ? (
              <BranchPrefixFeedback rawPrefix={localGitUsername} />
            ) : (
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                {t(
                  'components.settings.git.branchPrefixNoUsername',
                  'No Git username in git config.'
                )}
                <Button
                  type="button"
                  variant="link"
                  size="inlineText"
                  disabled={!ready}
                  onClick={() => {
                    focusCustomRef.current = true
                    void strategy.update('custom')
                  }}
                >
                  {t('components.settings.git.branchPrefixSetUsername', 'Set username')}
                </Button>
              </span>
            ),
            custom: (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Input
                  ref={customInputRef}
                  id={inputId}
                  density="compact"
                  value={customPrefixDraft}
                  onChange={(e) => {
                    const next = e.target.value
                    lastCommittedPrefixRef.current = next
                    setCustomPrefixDraft(next)
                    void custom.update(next)
                  }}
                  placeholder={t('auto.components.settings.GitPane.b559bf9899', 'e.g. feature')}
                  className="w-36"
                  readOnly={!ready}
                />
                <BranchPrefixFeedback rawPrefix={customPrefixDraft} />
              </span>
            ),
            none: null
          }}
        />
      </div>
    </SearchableSetting>
  )
}
