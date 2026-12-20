import { useEffect } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { useAppStore } from '../../../store'
import { BrowserPageWakePlaceholder } from '../../browser-pane/assemble-chrome/BrowserPageWakePlaceholder'
import {
  clearBrowserPageFreed,
  markBrowserPageFreed
} from '../../browser-pane/host-guest/retention/browser-freed-pages'
import { TabLeadingIcon } from '../../tab-bar/strip/TabLeadingIcon'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { BrowserDefaultZoomSetting } from './BrowserDefaultZoomSetting'
import { BrowserMemorySaverSetting } from './BrowserMemorySaverSetting'

function MemorySaverFixture(): React.JSX.Element | null {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  if (!settings) {
    return null
  }
  return (
    <div className="settings-view-shell bg-background p-8 text-foreground">
      <SettingsGroup>
        <BrowserDefaultZoomSetting value={0} onChange={() => {}} />
        <BrowserMemorySaverSetting settings={settings} updateSettings={updateSettings} />
      </SettingsGroup>
    </div>
  )
}

function MemorySaverAndWakeShowcase(): React.JSX.Element | null {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  useEffect(() => {
    markBrowserPageFreed('fixture-wake-page')
    return () => clearBrowserPageFreed('fixture-wake-page')
  }, [])
  if (!settings) {
    return null
  }
  return (
    <div className="settings-view-shell space-y-6 bg-background p-6 text-foreground">
      <SettingsGroup>
        <BrowserMemorySaverSetting settings={settings} updateSettings={updateSettings} />
      </SettingsGroup>
      <div className="space-y-3">
        <div className="flex items-center gap-1.5 rounded-lg bg-muted/40 p-1.5 text-xs">
          <div className="flex h-7 items-center rounded-md bg-background px-2.5 text-foreground">
            <TabLeadingIcon
              spec={{
                kind: 'browser',
                faviconUrl: null,
                loading: false,
                agentDriving: false,
                agentDrivingLabel: ''
              }}
              isActive
            />
            <span className="truncate font-medium">API Reference</span>
          </div>
          <div
            data-sleeping="true"
            className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-muted-foreground"
          >
            <TabLeadingIcon
              spec={{
                kind: 'browser',
                faviconUrl: null,
                loading: false,
                agentDriving: false,
                agentDrivingLabel: '',
                sleeping: true
              }}
              isActive={false}
            />
            <span className="truncate opacity-65">Release Notes</span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              Sleeping to save memory
            </span>
          </div>
        </div>
        <div className="relative h-56 overflow-hidden rounded-xl bg-muted/30">
          <BrowserPageWakePlaceholder
            browserTab={{
              id: 'fixture-wake-page',
              url: 'https://docs.knotport.ai/changelog/v0-1',
              title: 'Release Notes — Knotport',
              faviconUrl: null
            }}
            isActive
            isBlankTab={false}
            showFailureOverlay={false}
          />
        </div>
      </div>
    </div>
  )
}

export const on = defineFixture({ width: 720, render: () => <MemorySaverFixture /> })

export const settingsAndWake = defineFixture({
  width: 760,
  render: () => <MemorySaverAndWakeShowcase />
})

export const customHours = defineFixture({
  ...on,
  store: {
    settings: {
      ...getDefaultSettings('/fixture'),
      browserMemorySaverHours: 8,
      browserMemorySaverMaxHiddenLive: 4
    }
  }
})

export const off = defineFixture({
  ...on,
  store: {
    settings: {
      ...getDefaultSettings('/fixture'),
      browserGuestWorktreeRetentionBudget: false,
      browserMemorySaverHours: 8
    }
  }
})
