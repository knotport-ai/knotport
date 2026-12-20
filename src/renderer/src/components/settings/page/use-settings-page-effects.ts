import { cancelSettingsListReveal } from '../section-layout/settings-list-scroll'
import { resolveGeneralSubPage } from '../general/general-sub-pages'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useEffect } from 'react'
import { KNOTPORT_AUTOMATIC_UPDATE_PREPARE_EVENT } from '../../../../../shared/updater/updater-renderer-events'
import { toast } from 'sonner'
import { useAppStore } from '../../../store/index'
import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import { resolveAppearanceAccordionDeepLink } from '../appearance/appearance-usage-percentage-search'
import { registerWindowCloseGuard } from '../../../app-shell/shutdown/window-close-request-coordinator'
import { isIntentionalAppRestartInProgress } from '@/app-shell/updates/updater-beforeunload'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { translate } from '@/i18n/i18n'
import type { SettingsStoreModel } from './use-settings-store-model'
import type { SettingsInteractionController } from './use-settings-interaction-controller'
import {
  getSettingsSectionId,
  SHORTCUTS_ESCAPE_CONFIRM_TOAST_ID,
  SHORTCUTS_ESCAPE_CONFIRM_WINDOW_MS
} from '../navigation/settings-navigation-foundations'
import { normalizeSettingsNavigationTarget } from '../navigation/settings-navigation-types'
import {
  cancelPendingSettingsTargetFocus,
  holdSettingsTargetFocusRequest
} from '../navigation/settings-target-focus'

export function useSettingsPageEffects(
  model: SettingsStoreModel,
  interactions: SettingsInteractionController
): void {
  const {
    activeSectionId,
    setGeneralSubPage,
    setMcpServerSubPage,
    settingsHostScope,
    clearSettingsTarget,
    fetchKeybindings,
    fetchSettings,
    keybindings,
    refreshModelStates,
    setHighlightedSettingsTarget,
    setMountedSectionIds,
    setQuickCommandAddIntentSignal,
    setRemoteServerAddIntentSignal,
    consumeSettingsNavigation,
    setSshHostAddIntentSignal,
    setPendingNavRequestTick,
    setVoiceModelStatesLoading,
    settingsNavigationTarget,
    showDesktopOnlySettings
  } = model
  const {
    closeSettingsPageWithPromptGuard,
    hasUnsavedSourceControlAiPromptChangesRef,
    pendingNavSectionRef,
    pendingScrollTargetRef,
    pendingFocusTargetRef,
    pendingFocusWatchRef,
    promptDiscardSourceControlAiPromptChanges,
    searchInputRef,
    shortcutsEscapeConfirmUntilRef
  } = interactions

  useEffect(() => {
    if (activeSectionId !== 'general') {
      setGeneralSubPage(null)
    }
  }, [activeSectionId, setGeneralSubPage])

  // A server's page is one host's; another host or section goes back to the list.
  const settingsHostKey = runtimeTargetEnvironmentId(settingsHostScope.target)
  useEffect(() => {
    setMcpServerSubPage((page) =>
      page && activeSectionId === 'mcp-servers' && page.host === settingsHostKey ? page : null
    )
  }, [activeSectionId, settingsHostKey, setMcpServerSubPage])

  useEffect(() => {
    fetchSettings({
      deferOwnerWorktreeVisibilityDefaults: useAppStore.getState().settings === null
    })
    fetchKeybindings()
  }, [fetchKeybindings, fetchSettings])

  useEffect(() => {
    if (!showDesktopOnlySettings) {
      setVoiceModelStatesLoading(false)
      return
    }
    let canceled = false
    // An empty pre-scan state does not mean speech models are missing.
    setVoiceModelStatesLoading(true)
    void refreshModelStates().finally(() => {
      if (!canceled) {
        setVoiceModelStatesLoading(false)
      }
    })
    return () => {
      canceled = true
    }
  }, [refreshModelStates, setVoiceModelStatesLoading, showDesktopOnlySettings])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return
      }
      // Nested overlays own Escape before page navigation.
      if (hasVisibleOverlay()) {
        return
      }
      // IME composition owns Escape; ordinary controls may close Settings.
      if (event.isComposing) {
        return
      }
      if (activeSectionId === 'shortcuts') {
        event.preventDefault()
        const now = Date.now()
        if (now <= shortcutsEscapeConfirmUntilRef.current) {
          shortcutsEscapeConfirmUntilRef.current = 0
          toast.dismiss(SHORTCUTS_ESCAPE_CONFIRM_TOAST_ID)
          void closeSettingsPageWithPromptGuard()
          return
        }
        shortcutsEscapeConfirmUntilRef.current = now + SHORTCUTS_ESCAPE_CONFIRM_WINDOW_MS
        toast.info(
          translate(
            'auto.components.settings.Settings.acc7bbdefd',
            'Press Esc again to exit settings'
          ),
          {
            id: SHORTCUTS_ESCAPE_CONFIRM_TOAST_ID,
            duration: SHORTCUTS_ESCAPE_CONFIRM_WINDOW_MS,
            className: 'whitespace-nowrap'
          }
        )
        return
      }
      void closeSettingsPageWithPromptGuard()
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [activeSectionId, closeSettingsPageWithPromptGuard, shortcutsEscapeConfirmUntilRef])

  // Use the discard dialog for close/quit; a bare unload veto offers no way to resolve dirty state.
  useEffect(() => {
    const protectDraft = (event: Event): void => {
      if (hasUnsavedSourceControlAiPromptChangesRef.current) {
        event.preventDefault()
      }
    }
    window.addEventListener(KNOTPORT_AUTOMATIC_UPDATE_PREPARE_EVENT, protectDraft)
    const unregisterCloseGuard = registerWindowCloseGuard(() => {
      if (isIntentionalAppRestartInProgress()) {
        return true
      }
      if (!hasUnsavedSourceControlAiPromptChangesRef.current) {
        return true
      }
      return promptDiscardSourceControlAiPromptChanges()
    })
    return () => {
      unregisterCloseGuard()
      window.removeEventListener(KNOTPORT_AUTOMATIC_UPDATE_PREPARE_EVENT, protectDraft)
    }
  }, [hasUnsavedSourceControlAiPromptChangesRef, promptDiscardSourceControlAiPromptChanges])

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) {
        return
      }
      if (!keybindingMatchesAction('settings.search', event, getShortcutPlatform(), keybindings)) {
        return
      }
      const input = searchInputRef.current
      if (!input) {
        return
      }
      event.preventDefault()
      input.focus()
      input.select()
    }

    document.addEventListener('keydown', handleFindShortcut)
    return () => document.removeEventListener('keydown', handleFindShortcut)
  }, [keybindings, searchInputRef])

  useEffect(() => {
    if (!settingsNavigationTarget) {
      return
    }

    const normalizedTarget = normalizeSettingsNavigationTarget(settingsNavigationTarget)
    const paneSectionId = getSettingsSectionId(
      normalizedTarget.pane,
      normalizedTarget.repoId,
      undefined,
      normalizedTarget.sectionId
    )
    if (normalizedTarget.intent === 'toggle' && activeSectionId === paneSectionId) {
      clearSettingsTarget()
      void closeSettingsPageWithPromptGuard()
      return
    }
    if (normalizedTarget.pane === 'general') {
      setGeneralSubPage(resolveGeneralSubPage(normalizedTarget.sectionId))
    } else if (normalizedTarget.pane === 'mcp-servers') {
      const id = normalizedTarget.sectionId
      const host = runtimeTargetEnvironmentId(
        normalizedTarget.hostScope ?? settingsHostScope.target
      )
      setMcpServerSubPage(
        id
          ? { id, title: translate('settings.mcpServers.serverFallbackTitle', 'MCP server'), host }
          : null
      )
    }
    cancelSettingsListReveal()
    consumeSettingsNavigation(normalizedTarget)
    // A newer navigation supersedes any focus an earlier deep link is still waiting to give.
    cancelPendingSettingsTargetFocus({ pendingFocusTargetRef, pendingFocusWatchRef })
    pendingNavSectionRef.current = paneSectionId
    pendingScrollTargetRef.current =
      normalizedTarget.pane === 'bots' || normalizedTarget.pane === 'mcp-servers'
        ? paneSectionId
        : (normalizedTarget.sectionId ?? paneSectionId)
    if (normalizedTarget.focusFirstControl && normalizedTarget.sectionId) {
      holdSettingsTargetFocusRequest(
        { pendingFocusTargetRef, pendingFocusWatchRef },
        normalizedTarget.sectionId
      )
    }
    setHighlightedSettingsTarget(
      normalizedTarget.pane === 'developer-permissions' && normalizedTarget.sectionId
        ? { id: normalizedTarget.sectionId }
        : null
    )

    if (normalizedTarget.pane === 'appearance') {
      const accordion = resolveAppearanceAccordionDeepLink(normalizedTarget.sectionId)
      if (accordion) {
        useAppStore.getState().setAppearanceAccordionDeepLink(accordion)
      }
    }
    if (normalizedTarget.intent === 'add-quick-command') {
      setQuickCommandAddIntentSignal((signal) => signal + 1)
    } else if (normalizedTarget.intent === 'add-ssh-host') {
      setSshHostAddIntentSignal((signal) => signal + 1)
    } else if (normalizedTarget.intent === 'add-remote-knotport-server') {
      setRemoteServerAddIntentSignal((signal) => signal + 1)
    }
    setMountedSectionIds((previous) => {
      if (previous.has(paneSectionId)) {
        return previous
      }
      return new Set(previous).add(paneSectionId)
    })
    // Pending refs cannot rerun scrolling; trigger a render even if visible sections stay unchanged.
    setPendingNavRequestTick((tick) => tick + 1)
    clearSettingsTarget()
  }, [
    activeSectionId,
    clearSettingsTarget,
    closeSettingsPageWithPromptGuard,
    pendingNavSectionRef,
    pendingScrollTargetRef,
    pendingFocusTargetRef,
    pendingFocusWatchRef,
    setHighlightedSettingsTarget,
    setMountedSectionIds,
    setPendingNavRequestTick,
    setQuickCommandAddIntentSignal,
    setRemoteServerAddIntentSignal,
    consumeSettingsNavigation,
    setGeneralSubPage,
    setMcpServerSubPage,
    settingsHostScope.target,
    setSshHostAddIntentSignal,
    settingsNavigationTarget
  ])
}
