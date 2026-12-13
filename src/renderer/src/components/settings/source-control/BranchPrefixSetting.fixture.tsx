import { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { BranchPrefixSetting } from './BranchPrefixSetting'

function Frame({
  strategy,
  custom = '',
  username
}: {
  strategy: GlobalSettings['branchPrefix']
  custom?: string
  username: string
}): React.JSX.Element {
  const [settings, setSettings] = useState<GlobalSettings>({
    ...getDefaultSettings('/Users/me'),
    branchPrefix: strategy,
    branchPrefixCustom: custom
  })
  return (
    <div className="settings-view-shell bg-background p-6 text-foreground">
      <SettingsGroup>
        <BranchPrefixSetting
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          settings={settings}
          updateSettings={(updates) => setSettings((current) => ({ ...current, ...updates }))}
          displayedGitUsername={username}
        />
      </SettingsGroup>
    </div>
  )
}

// Fixtures share one window.api, so each sets the global username it expects.
function stubGlobalGitUsername(username: string): void {
  Reflect.set(window.api.repos, 'getGlobalGitUsername', async () => username)
}

export const gitUsername = defineFixture({
  width: 720,
  render: () => <Frame strategy="git-username" username="alex" />
})
export const noGitUsername = defineFixture({
  width: 720,
  setup: () => stubGlobalGitUsername(''),
  render: () => <Frame strategy="git-username" username="" />
})
// No local Git repo resolved a username: the preview reads the global config through main.
export const globalGitUsername = defineFixture({
  width: 720,
  setup: () => stubGlobalGitUsername('alex'),
  render: () => <Frame strategy="git-username" username="" />
})
export const custom = defineFixture({
  width: 720,
  render: () => <Frame strategy="custom" custom="feature" username="alex" />
})
