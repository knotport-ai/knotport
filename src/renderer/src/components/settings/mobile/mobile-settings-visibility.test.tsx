// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { renderMobileSettingsSection } from '../page/settings-setup-workflow-section-renderers'
import { ActiveSettingsSectionProvider } from '../section-layout/SettingsSection'
import { useSettingsNavigationMetadata } from '../navigation/useSettingsNavigationMetadata'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create<Partial<AppState>>(() => ({
      activeView: 'settings',
      activeWorktreeId: null,
      settingsSearchQuery: ''
    }))
  }
})
vi.mock('@/components/settings/mobile/MobileSettingsPane', () => ({
  MobileSettingsPane: () => <div data-testid="mobile-settings-pane">Mobile settings pane</div>
}))
vi.mock('@/store/repos/user-managed-repos', () => ({
  useUserManagedRepos: () => []
}))
vi.mock('@/store/slices/runtime-status/views/use-runtime-status-view', () => ({
  useAppStoreWithHostStatuses: () => [true, true] as const
}))
vi.mock('../repository/hooks/use-supported-group-hook-settings', () => ({
  useSupportedGroupHookSettings: () => []
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBotsEnabled: () => false,
  useBots: () => []
}))
vi.mock('@/store/projects/use-project-host-setup-projection', () => ({
  useProjectHostSetupProjection: () => ({ projects: [], setups: [] })
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  useChatSettingsOwnPermissions: () => false,
  useStructuredAgentSessionHostQueuesMessages: () => false
}))
vi.mock('@/lib/work-items/linear/useLinearProviderConnected', () => ({
  useLinearProviderConnected: () => false
}))
vi.mock('../navigation/use-mcp-servers-available', () => ({
  useMcpServersAvailable: () => false
}))
vi.mock('../navigation/use-settings-navigation-windows-host', () => ({
  useSettingsNavigationWindowsHost: () => ({
    isLocalWindowsHost: false,
    isWindowsTerminalHost: false
  })
}))
vi.mock('@/runtime/hosts/capabilities/useWindowsTerminalCapabilityOwnerKey', () => ({
  useWindowsTerminalCapabilityOwnerKey: () => 'local'
}))

function stubMobileBridge(canPair: boolean): void {
  vi.stubGlobal('api', { mobile: { canPair } })
}

type MobileSettingsRenderContext = Parameters<typeof renderMobileSettingsSection>[0]

function makeRenderContext(opts: {
  showMobileButton: boolean
  showDesktopOnlySettings?: boolean
}): MobileSettingsRenderContext {
  const settings = {
    ...getDefaultSettings('/fixture-home'),
    showMobileButton: opts.showMobileButton
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: renderMobileSettingsSection only reads model, navigation.getSectionSearchEntries, and view.isSectionMounted.
  return {
    model: {
      settings,
      showDesktopOnlySettings: opts.showDesktopOnlySettings ?? true
    },
    navigation: {
      getSectionSearchEntries: () => []
    },
    view: {
      isSectionMounted: () => true
    }
  } as unknown as MobileSettingsRenderContext
}

function NavProbe(): React.JSX.Element {
  const sections = useSettingsNavigationMetadata()
  return (
    <div data-has-mobile={sections.some((section) => section.id === 'mobile') ? 'yes' : 'no'} />
  )
}

beforeEach(() => {
  stubMobileBridge(true)
  useAppStore.setState({
    activeView: 'settings',
    settingsSearchQuery: '',
    settings: { ...getDefaultSettings('/fixture-home'), showMobileButton: false }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('keeps Phone & Gateways visible in Settings even when the rail Phone button is hidden', () => {
  const { container } = render(
    <ActiveSettingsSectionProvider value="mobile">
      <NavProbe />
      {renderMobileSettingsSection(makeRenderContext({ showMobileButton: false }))}
    </ActiveSettingsSectionProvider>
  )
  expect(container.querySelector('[data-has-mobile]')?.getAttribute('data-has-mobile')).toBe('yes')
  expect(screen.getByTestId('mobile-settings-pane')).toBeTruthy()
})

it('hides Phone & Gateways in Settings when the host cannot pair or is not a desktop host', () => {
  stubMobileBridge(false)
  const { container, rerender } = render(
    <>
      <NavProbe />
      {renderMobileSettingsSection(makeRenderContext({ showMobileButton: true }))}
    </>
  )
  expect(container.querySelector('[data-has-mobile]')?.getAttribute('data-has-mobile')).toBe('no')
  expect(screen.queryByTestId('mobile-settings-pane')).toBeNull()

  stubMobileBridge(true)
  rerender(
    <>
      {renderMobileSettingsSection(
        makeRenderContext({ showMobileButton: true, showDesktopOnlySettings: false })
      )}
    </>
  )
  expect(screen.queryByTestId('mobile-settings-pane')).toBeNull()
})
