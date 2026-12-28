import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { AppIconSelector } from './AppIconSelector'
import { AppearanceInterfaceSection } from './AppearanceInterfaceSection'

const settings = getDefaultSettings('/home/fixture')

export const defaultView = defineFixture({
  width: 800,
  render: () => (
    <div className="space-y-6">
      <SettingsGroup title="Interface">
        <AppearanceInterfaceSection
          settings={settings}
          updateSettings={() => {}}
          applyTheme={() => {}}
          fontSuggestions={[]}
          isDesktopMac={false}
          isDesktopWindows={false}
        />
      </SettingsGroup>
      <SettingsGroup title="App icon" bodyClassName="py-4">
        <AppIconSelector value={settings.appIcon} onChange={() => {}} />
      </SettingsGroup>
    </div>
  )
})

export const languageMenu = defineFixture({
  width: 800,
  render: () => (
    <SettingsGroup>
      <AppearanceInterfaceSection
        settings={settings}
        updateSettings={() => {}}
        applyTheme={() => {}}
        fontSuggestions={[]}
        isDesktopMac={false}
        isDesktopWindows={false}
      />
    </SettingsGroup>
  ),
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('button[aria-label="Language"]')?.click()
  }
})
