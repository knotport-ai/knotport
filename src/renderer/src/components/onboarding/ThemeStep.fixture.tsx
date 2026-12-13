import { useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { ThemeStep } from './ThemeStep'

function stubGhosttyPreview(): void {
  const settingsApi = window.api?.settings
  if (settingsApi) {
    settingsApi.previewGhosttyImport = async () => ({
      found: false,
      diff: {},
      unsupportedKeys: []
    })
  }
}

function ThemeStepHarness({ initialTheme }: { initialTheme: GlobalSettings['theme'] }) {
  const [settings, setSettings] = useState<GlobalSettings>(() => ({
    ...getDefaultSettings('/Users/preview'),
    theme: initialTheme
  }))
  const [theme, setTheme] = useState(initialTheme)
  return (
    <div className="p-6">
      <ThemeStep
        theme={theme}
        onThemeChange={setTheme}
        settings={settings}
        updateSettings={async (updates) => setSettings((current) => ({ ...current, ...updates }))}
      />
    </div>
  )
}

export const darkMode = defineFixture({
  width: 1036,
  setup: stubGhosttyPreview,
  render: () => <ThemeStepHarness initialTheme="dark" />
})

export const lightMode = defineFixture({
  width: 1036,
  setup: stubGhosttyPreview,
  render: () => <ThemeStepHarness initialTheme="light" />
})

export const systemNarrow = defineFixture({
  width: 760,
  setup: stubGhosttyPreview,
  render: () => <ThemeStepHarness initialTheme="system" />
})
