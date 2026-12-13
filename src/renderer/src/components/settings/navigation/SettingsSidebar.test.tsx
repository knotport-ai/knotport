// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Bot, Settings, SlidersHorizontal, Terminal } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { useAppStore } from '@/store/index'
import { useSettingsPageEffects } from '../page/use-settings-page-effects'
import type { SettingsInteractionController } from '../page/use-settings-interaction-controller'
import type { SettingsStoreModel } from '../page/use-settings-store-model'
import { SettingsSidebar } from './SettingsSidebar'
import { getSettingsSectionId } from './settings-navigation-foundations'
import { NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID } from './settings-navigation-types'
import type { SettingsSearchResult } from './settings-search-results'

vi.mock('../setup-guide/settings-setup-guide-progress', () => ({
  useSettingsSetupGuideProgress: () => ({
    ready: true,
    doneCount: 1,
    total: 1,
    firstIncompleteStepId: null
  })
}))

afterEach(() => {
  cleanup()
  useAppStore.setState({
    settingsSearchInputQuery: '',
    settingsSearchQuery: '',
    settingsNavigationTarget: null
  })
})

const GENERAL_GROUPS = [
  {
    id: 'setup',
    title: 'Set up',
    sections: [
      { id: 'general', title: 'General', icon: Settings },
      { id: 'bots', title: 'Bots', icon: Bot }
    ]
  },
  {
    id: 'interface',
    title: 'Interface',
    sections: [{ id: 'terminal', title: 'Terminal', icon: Terminal }]
  }
]

const MIXED_SEARCH_CANDIDATES: SettingsSearchResult[] = [
  {
    key: 'general\u0000General',
    section: {
      id: 'general',
      title: 'General',
      description: 'General settings',
      icon: Settings,
      searchEntries: [],
      group: 'setup'
    },
    entry: { title: 'General' },
    isPane: true,
    targetId: 'general'
  },
  {
    key: 'terminal\u0000Terminal font',
    section: {
      id: 'terminal',
      title: 'Terminal',
      description: 'Terminal settings',
      icon: Terminal,
      searchEntries: [],
      group: 'interface'
    },
    entry: { title: 'Terminal font', keywords: ['font'] },
    isPane: false,
    targetId: 'terminal-font'
  },
  {
    key: 'repo-knotport\u0000knotport',
    section: {
      id: 'repo-knotport',
      title: 'knotport',
      description: 'Git repository',
      icon: SlidersHorizontal,
      searchEntries: [],
      group: 'repositories'
    },
    entry: { title: 'knotport' },
    isPane: true,
    targetId: 'repo-knotport'
  }
]

describe('SettingsSidebar', () => {
  it('does not render the legacy Projects section or empty state', () => {
    render(
      <SettingsSidebar
        activeSectionId="general"
        settings={null}
        generalGroups={GENERAL_GROUPS}
        searchCandidates={MIXED_SEARCH_CANDIDATES}
        setupGuideProgress={{
          ready: true,
          doneCount: 1,
          total: 1,
          firstIncompleteStepId: null
        }}
        onBack={vi.fn()}
        onSelectSection={vi.fn()}
        onOpenSearchResult={vi.fn()}
      />
    )

    expect(screen.getByText('General')).toBeTruthy()
    expect(screen.getByText('Terminal')).toBeTruthy()
    expect(screen.queryByText('Projects')).toBeNull()
    expect(screen.queryByText('No projects added yet.')).toBeNull()
    expect(screen.queryByText('knotport')).toBeNull()
    expect(screen.queryByText('Privacy')).toBeNull()
    expect(screen.queryByText('No telemetry')).toBeNull()
    expect(screen.queryByText('Send app diagnostics to support')).toBeNull()
  })

  it('does not surface legacy Projects entries in sidebar search results', () => {
    render(
      <SettingsSidebar
        activeSectionId="general"
        settings={null}
        generalGroups={GENERAL_GROUPS}
        searchCandidates={MIXED_SEARCH_CANDIDATES}
        setupGuideProgress={{
          ready: true,
          doneCount: 1,
          total: 1,
          firstIncompleteStepId: null
        }}
        onBack={vi.fn()}
        onSelectSection={vi.fn()}
        onOpenSearchResult={vi.fn()}
      />
    )

    const searchInput = screen.getByRole('combobox', { name: 'Search settings' })
    fireEvent.change(searchInput, { target: { value: 'knotport' } })

    expect(screen.queryByRole('option')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('knotport')

    fireEvent.change(searchInput, { target: { value: 'No telemetry' } })
    expect(screen.queryByRole('option')).toBeNull()

    fireEvent.change(searchInput, { target: { value: 'Terminal font' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
  })

  it('falls back to General when opening Settings with a stale repository target while preserving privacy targets', () => {
    useAppStore.getState().openSettingsTarget({
      pane: 'repo',
      repoId: 'knotport',
      sectionId: 'project-secrets'
    })

    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'general',
      repoId: null
    })
    expect(getSettingsSectionId('repo', 'knotport', undefined, 'project-secrets')).toBe('general')

    useAppStore.getState().openSettingsTarget({
      pane: 'privacy',
      repoId: null,
      sectionId: 'privacy-trust-controls'
    })

    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'privacy',
      repoId: null,
      sectionId: 'privacy-trust-controls'
    })
    expect(getSettingsSectionId('privacy', null, undefined, 'privacy-trust-controls')).toBe(
      'privacy'
    )
  })

  it('normalizes a stale persisted repository target inside Settings page effects', () => {
    const clearSettingsTarget = vi.fn()
    const consumeSettingsNavigation = vi.fn()
    const setGeneralSubPage = vi.fn()
    const setPendingNavRequestTick = vi.fn()
    let mounted = new Set<string>()
    const setMountedSectionIds = vi.fn(
      (updater: Set<string> | ((previous: Set<string>) => Set<string>)) => {
        mounted = typeof updater === 'function' ? updater(mounted) : updater
      }
    )
    const pendingNavSectionRef = { current: null as string | null }
    const pendingScrollTargetRef = { current: null as string | null }

    const model = {
      activeSectionId: 'terminal',
      setGeneralSubPage,
      setMcpServerSubPage: vi.fn(),
      settingsHostScope: { target: { kind: 'local' as const }, available: true },
      clearSettingsTarget,
      fetchKeybindings: vi.fn(),
      fetchSettings: vi.fn(),
      keybindings: {},
      refreshModelStates: vi.fn(async () => {}),
      setHighlightedSettingsTarget: vi.fn(),
      setMountedSectionIds,
      setQuickCommandAddIntentSignal: vi.fn(),
      setRemoteServerAddIntentSignal: vi.fn(),
      consumeSettingsNavigation,
      setSshHostAddIntentSignal: vi.fn(),
      setPendingNavRequestTick,
      setVoiceModelStatesLoading: vi.fn(),
      settings: getDefaultSettings('/tmp/knotport-test'),
      settingsNavigationTarget: {
        pane: 'repo' as const,
        repoId: 'knotport',
        sectionId: 'project-secrets',
        focusFirstControl: true
      },
      showDesktopOnlySettings: false
    } as unknown as SettingsStoreModel

    const interactions = {
      closeSettingsPageWithPromptGuard: vi.fn(async () => {}),
      hasUnsavedSourceControlAiPromptChangesRef: { current: false },
      pendingNavSectionRef,
      pendingScrollTargetRef,
      pendingFocusTargetRef: { current: null },
      pendingFocusWatchRef: { current: null },
      promptDiscardSourceControlAiPromptChanges: vi.fn(async () => true),
      searchInputRef: { current: null },
      shortcutsEscapeConfirmUntilRef: { current: 0 }
    } as unknown as SettingsInteractionController

    function Harness(): null {
      useSettingsPageEffects(model, interactions)
      return null
    }

    render(<Harness />)

    expect(consumeSettingsNavigation).toHaveBeenCalledWith({ pane: 'general', repoId: null })
    expect(setGeneralSubPage).toHaveBeenCalledWith(null)
    expect(pendingNavSectionRef.current).toBe('general')
    expect(pendingScrollTargetRef.current).toBe('general')
    expect(mounted.has('general')).toBe(true)
    expect(mounted.has('repo-knotport')).toBe(false)
    expect(setPendingNavRequestTick).toHaveBeenCalledTimes(1)
    expect(clearSettingsTarget).toHaveBeenCalledTimes(1)
  })

  it('mounts the Privacy section when navigating directly to a privacy target inside Settings page effects', () => {
    const clearSettingsTarget = vi.fn()
    const consumeSettingsNavigation = vi.fn()
    const setGeneralSubPage = vi.fn()
    const setPendingNavRequestTick = vi.fn()
    let mounted = new Set<string>()
    const setMountedSectionIds = vi.fn(
      (updater: Set<string> | ((previous: Set<string>) => Set<string>)) => {
        mounted = typeof updater === 'function' ? updater(mounted) : updater
      }
    )
    const pendingNavSectionRef = { current: null as string | null }
    const pendingScrollTargetRef = { current: null as string | null }

    const model = {
      activeSectionId: 'terminal',
      setGeneralSubPage,
      setMcpServerSubPage: vi.fn(),
      settingsHostScope: { target: { kind: 'local' as const }, available: true },
      clearSettingsTarget,
      fetchKeybindings: vi.fn(),
      fetchSettings: vi.fn(),
      keybindings: {},
      refreshModelStates: vi.fn(async () => {}),
      setHighlightedSettingsTarget: vi.fn(),
      setMountedSectionIds,
      setQuickCommandAddIntentSignal: vi.fn(),
      setRemoteServerAddIntentSignal: vi.fn(),
      consumeSettingsNavigation,
      setSshHostAddIntentSignal: vi.fn(),
      setPendingNavRequestTick,
      setVoiceModelStatesLoading: vi.fn(),
      settings: getDefaultSettings('/tmp/knotport-test'),
      settingsNavigationTarget: {
        pane: 'privacy' as const,
        repoId: null,
        sectionId: 'privacy-trust-controls'
      },
      showDesktopOnlySettings: false
    } as unknown as SettingsStoreModel

    const interactions = {
      closeSettingsPageWithPromptGuard: vi.fn(async () => {}),
      hasUnsavedSourceControlAiPromptChangesRef: { current: false },
      pendingNavSectionRef,
      pendingScrollTargetRef,
      pendingFocusTargetRef: { current: null },
      pendingFocusWatchRef: { current: null },
      promptDiscardSourceControlAiPromptChanges: vi.fn(async () => true),
      searchInputRef: { current: null },
      shortcutsEscapeConfirmUntilRef: { current: 0 }
    } as unknown as SettingsInteractionController

    function Harness(): null {
      useSettingsPageEffects(model, interactions)
      return null
    }

    render(<Harness />)

    expect(consumeSettingsNavigation).toHaveBeenCalledWith({
      pane: 'privacy',
      repoId: null,
      sectionId: 'privacy-trust-controls'
    })
    expect(pendingNavSectionRef.current).toBe('privacy')
    expect(pendingScrollTargetRef.current).toBe('privacy-trust-controls')
    expect(mounted.has('privacy')).toBe(true)
    expect(setPendingNavRequestTick).toHaveBeenCalledTimes(1)
    expect(clearSettingsTarget).toHaveBeenCalledTimes(1)
  })

  it('redirects legacy share-skills targets into Network (artifacts) with the skill sharing anchor', () => {
    useAppStore.getState().openSettingsTarget({
      pane: 'share-skills',
      repoId: null
    })

    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'artifacts',
      repoId: null,
      sectionId: NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
    })
    expect(getSettingsSectionId('share-skills', null)).toBe('artifacts')

    const clearSettingsTarget = vi.fn()
    const consumeSettingsNavigation = vi.fn()
    const setPendingNavRequestTick = vi.fn()
    let mounted = new Set<string>()
    const setMountedSectionIds = vi.fn(
      (updater: Set<string> | ((previous: Set<string>) => Set<string>)) => {
        mounted = typeof updater === 'function' ? updater(mounted) : updater
      }
    )
    const pendingNavSectionRef = { current: null as string | null }
    const pendingScrollTargetRef = { current: null as string | null }

    const model = {
      activeSectionId: 'general',
      setGeneralSubPage: vi.fn(),
      setMcpServerSubPage: vi.fn(),
      settingsHostScope: { target: { kind: 'local' as const }, available: true },
      clearSettingsTarget,
      fetchKeybindings: vi.fn(),
      fetchSettings: vi.fn(),
      keybindings: {},
      refreshModelStates: vi.fn(async () => {}),
      setHighlightedSettingsTarget: vi.fn(),
      setMountedSectionIds,
      setQuickCommandAddIntentSignal: vi.fn(),
      setRemoteServerAddIntentSignal: vi.fn(),
      consumeSettingsNavigation,
      setSshHostAddIntentSignal: vi.fn(),
      setPendingNavRequestTick,
      setVoiceModelStatesLoading: vi.fn(),
      settings: getDefaultSettings('/tmp/knotport-test'),
      settingsNavigationTarget: {
        pane: 'share-skills' as const,
        repoId: null
      },
      showDesktopOnlySettings: true
    } as unknown as SettingsStoreModel

    const interactions = {
      closeSettingsPageWithPromptGuard: vi.fn(async () => {}),
      hasUnsavedSourceControlAiPromptChangesRef: { current: false },
      pendingNavSectionRef,
      pendingScrollTargetRef,
      pendingFocusTargetRef: { current: null },
      pendingFocusWatchRef: { current: null },
      promptDiscardSourceControlAiPromptChanges: vi.fn(async () => true),
      searchInputRef: { current: null },
      shortcutsEscapeConfirmUntilRef: { current: 0 }
    } as unknown as SettingsInteractionController

    function Harness(): null {
      useSettingsPageEffects(model, interactions)
      return null
    }

    render(<Harness />)

    expect(consumeSettingsNavigation).toHaveBeenCalledWith({
      pane: 'artifacts',
      repoId: null,
      sectionId: NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
    })
    expect(pendingNavSectionRef.current).toBe('artifacts')
    expect(pendingScrollTargetRef.current).toBe(NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID)
    expect(mounted.has('artifacts')).toBe(true)
    expect(mounted.has('share-skills')).toBe(false)
    expect(setPendingNavRequestTick).toHaveBeenCalledTimes(1)
    expect(clearSettingsTarget).toHaveBeenCalledTimes(1)
  })

  it('redirects legacy shared-links targets into Network (artifacts) without mounting shared-links', () => {
    useAppStore.getState().openSettingsTarget({
      pane: 'shared-links',
      repoId: null
    })

    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'artifacts',
      repoId: null
    })
    expect(getSettingsSectionId('shared-links', null)).toBe('artifacts')

    const clearSettingsTarget = vi.fn()
    const consumeSettingsNavigation = vi.fn()
    const setPendingNavRequestTick = vi.fn()
    let mounted = new Set<string>()
    const setMountedSectionIds = vi.fn(
      (updater: Set<string> | ((previous: Set<string>) => Set<string>)) => {
        mounted = typeof updater === 'function' ? updater(mounted) : updater
      }
    )
    const pendingNavSectionRef = { current: null as string | null }
    const pendingScrollTargetRef = { current: null as string | null }

    const model = {
      activeSectionId: 'general',
      setGeneralSubPage: vi.fn(),
      setMcpServerSubPage: vi.fn(),
      settingsHostScope: { target: { kind: 'local' as const }, available: true },
      clearSettingsTarget,
      fetchKeybindings: vi.fn(),
      fetchSettings: vi.fn(),
      keybindings: {},
      refreshModelStates: vi.fn(async () => {}),
      setHighlightedSettingsTarget: vi.fn(),
      setMountedSectionIds,
      setQuickCommandAddIntentSignal: vi.fn(),
      setRemoteServerAddIntentSignal: vi.fn(),
      consumeSettingsNavigation,
      setSshHostAddIntentSignal: vi.fn(),
      setPendingNavRequestTick,
      setVoiceModelStatesLoading: vi.fn(),
      settings: getDefaultSettings('/tmp/knotport-test'),
      settingsNavigationTarget: {
        pane: 'shared-links' as const,
        repoId: null
      },
      showDesktopOnlySettings: true
    } as unknown as SettingsStoreModel

    const interactions = {
      closeSettingsPageWithPromptGuard: vi.fn(async () => {}),
      hasUnsavedSourceControlAiPromptChangesRef: { current: false },
      pendingNavSectionRef,
      pendingScrollTargetRef,
      pendingFocusTargetRef: { current: null },
      pendingFocusWatchRef: { current: null },
      promptDiscardSourceControlAiPromptChanges: vi.fn(async () => true),
      searchInputRef: { current: null },
      shortcutsEscapeConfirmUntilRef: { current: 0 }
    } as unknown as SettingsInteractionController

    function Harness(): null {
      useSettingsPageEffects(model, interactions)
      return null
    }

    render(<Harness />)

    expect(consumeSettingsNavigation).toHaveBeenCalledWith({
      pane: 'artifacts',
      repoId: null
    })
    expect(pendingNavSectionRef.current).toBe('artifacts')
    expect(pendingScrollTargetRef.current).toBe('artifacts')
    expect(mounted.has('artifacts')).toBe(true)
    expect(mounted.has('shared-links')).toBe(false)
    expect(setPendingNavRequestTick).toHaveBeenCalledTimes(1)
    expect(clearSettingsTarget).toHaveBeenCalledTimes(1)
  })
})
