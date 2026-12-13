// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installWebPreloadApi } from '@/web/web-preload-api'
import { useAppStore } from '@/store/index'
import { getLocalAgentPreflightContext } from '@/runtime/hosts/preflight/local-preflight-context'
import { localAgentInventoryContextKey } from '@/runtime/hosts/preflight/local-preflight-context-key'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { ActiveSettingsSectionProvider } from '../section-layout/SettingsSection'
import { renderAgentsSettingsSection } from '../page/settings-capability-section-renderers'
import type { SettingsRenderContext } from '../page/settings-render-context'
import { buildSettingsNavigationMetadata } from '../navigation/useSettingsNavigationMetadata'
import {
  buildSettingsSearchResults,
  rankSettingsSearchResults
} from '../navigation/settings-search-results'
import { getAgentsPaneSearchEntries } from './agents-search'

beforeAll(() => {
  installWebPreloadApi()
})

afterEach(() => {
  cleanup()
})

function buildAgentsRenderContext(): SettingsRenderContext {
  const settings = getDefaultSettings('/test')
  const state = useAppStore.getState()
  const contextKey = localAgentInventoryContextKey(
    getLocalAgentPreflightContext(state, undefined, undefined, undefined),
    true
  )
  useAppStore.setState({
    settings,
    settingsSearchQuery: '',
    runtimeEnvironments: [],
    localDetectedAgentIdsByContext: {
      ...state.localDetectedAgentIdsByContext,
      [contextKey]: ['claude', 'codex']
    }
  })

  return {
    model: {
      settings,
      updateSettings: () => {},
      updateSettingsOrThrow: async () => {},
      settingsHostScope: LOCAL_SETTINGS_HOST_SCOPE,
      showDesktopOnlySettings: true,
      runtimeEnvironments: []
    },
    navigation: {
      getSectionSearchEntries: () => getAgentsPaneSearchEntries()
    },
    terminal: {
      localWslSupportedPlatform: false,
      localWindowsRuntimeCapabilities: {
        wslAvailable: false,
        wslDistros: [],
        isLoading: false
      }
    },
    view: {
      isSectionMounted: (id: string) => id === 'agents'
    }
  } as unknown as SettingsRenderContext
}

describe('Settings -> Agents omits legacy Open agents as surface switcher', () => {
  it('does not render Open agents as, Choose per agent, or per-agent Chat/CLI controls while keeping other agent settings intact', () => {
    const context = buildAgentsRenderContext()
    render(
      <TooltipProvider>
        <ActiveSettingsSectionProvider value="agents">
          {renderAgentsSettingsSection(context)}
        </ActiveSettingsSectionProvider>
      </TooltipProvider>
    )

    expect(screen.queryByText('Open agents as')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Open agents as' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Choose per agent/i })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: /Open .* as/i })).toBeNull()

    expect(screen.getByText('Default agent')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Permissions' })).toBeTruthy()
    expect(screen.getByText('Installed')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Claude' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Codex' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Claude availability' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Codex availability' })).toBeTruthy()
    expect(screen.getByText('Agent status hooks')).toBeTruthy()
  })

  it('excludes Open agents as and Open as chat or CLI from Agents search entries and Settings search results', () => {
    const entries = getAgentsPaneSearchEntries()
    expect(entries.some((entry) => entry.title === 'Open agents as')).toBe(false)
    expect(entries.some((entry) => entry.title === 'Open as chat or CLI')).toBe(false)
    expect(
      entries.some(
        (entry) => 'targetSectionId' in entry && entry.targetSectionId === 'agents-default-surface'
      )
    ).toBe(false)
    expect(entries.some((entry) => entry.title === 'Default agent')).toBe(true)
    expect(entries.some((entry) => entry.title === 'Agent permissions')).toBe(true)

    const sections = buildSettingsNavigationMetadata({
      isMac: true,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    const results = buildSettingsSearchResults(sections, () => undefined)

    const openAgentsAsHits = rankSettingsSearchResults('Open agents as', results).filter(
      (result) => result.section.id === 'agents'
    )
    expect(openAgentsAsHits).toEqual([])

    const openAsChatOrCliHits = rankSettingsSearchResults('Open as chat or CLI', results).filter(
      (result) => result.section.id === 'agents'
    )
    expect(openAsChatOrCliHits).toEqual([])

    const defaultAgentHits = rankSettingsSearchResults('Default agent', results).filter(
      (result) => result.section.id === 'agents'
    )
    expect(defaultAgentHits.length).toBeGreaterThan(0)
  })
})
