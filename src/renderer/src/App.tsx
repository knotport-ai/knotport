import { BrowserFilePreviewPopup } from '@/components/browser-pane/file-popup/BrowserFilePreviewPopup'
import './app-shell/stage/stage.css'
import { StageContext } from './app-shell/stage/stage-context'
import { useSpatialBudget } from './app-shell/stage/use-spatial-budget'
import { MessageUnreadSync } from './attention/unread/MessageUnreadSync'
import { ActivityUnreadProjectionHost } from './components/activity/inbox/ActivityUnreadProjectionHost'
import { StartSetupContext } from './app-shell/startup/automatic-guidance'
import { PluginUpdateReviewHost } from './components/plugins/dialogs/PluginUpdateReviewHost'
import { useCallback, useEffect, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from './components/dismiss/confirmation/confirmation-dialog'
import { BrowserWebAuthnAccountDialog } from './components/browser-pane/page-prompts/browser-webauthn-account-dialog'
import { BrowserExtensionInstallDialog } from './components/browser-pane/page-prompts/browser-extension-install-dialog'
import { BrowserPagePrompts } from './components/browser-pane/page-prompts/browser-page-prompts'
import { LinkRoutingPreferenceDialogProvider } from './components/link-actions/link-routing-preference-dialog'
import { SkillFreshnessNudge } from './components/skills/freshness/SkillFreshnessNudge'
import PinnedTabCloseDialog from './components/terminal-pane/layout/close/PinnedTabCloseDialog'
import RunningTerminalCloseDialog from './components/terminal-pane/layout/close/RunningTerminalCloseDialog'
import WorktreeBaseFallbackDialog from './components/sidebar/workspace-creation/base-ref-update/WorktreeBaseFallbackDialog'
import AccountSwitchDialog from './components/provider-accounts/account-switch/AccountSwitchDialog'
import { UnreadDockBadgeSync } from './attention/unread/UnreadDockBadgeSync'
import { isLocalDesktopHost } from './app-shell/platform/web-client-location'
import { AppBackgroundServices } from './app-shell/AppBackgroundServices'
import { AppRootSurfaces } from './app-shell/AppRootSurfaces'
import { ComputerUseStartup } from './app-shell/startup/ComputerUseStartup'
import { DefaultBotStartup } from './app-shell/startup/DefaultBotStartup'
import { AppWorkspaceShell } from './app-shell/AppWorkspaceShell'
import { WindowControls } from './app-shell/chrome/WindowControls'
import {
  MAC_TRAFFIC_LIGHTS_WIDTH,
  WINDOW_CONTROLS_HEIGHT,
  WINDOW_CONTROLS_WIDTH,
  hasCustomTitleBar,
  isMac,
  supportsLinuxTilingWindowMode
} from './app-shell/chrome/app-window-chrome'
import { useAppChromeLayout } from './app-shell/chrome/use-app-chrome-layout'
import { useAppSessionPersistence } from './app-shell/storage/use-app-session-persistence'
import { useAppShellServices } from './app-shell/use-app-shell-services'
import { useAppStartupHydration } from './app-shell/startup/use-app-startup-hydration'
import { startNativeChatDraftLoad } from './components/native-chat/drafts/native-chat-draft-startup'
import { runWslMoveRendererStoreRewrites } from './lib/workspace/persistence/wsl-move-renderer-store-rewrites'
import { runWslDriveUncRendererStoreRewrites } from './lib/workspace/persistence/wsl-drive-unc-renderer-store-rewrites'
import { useDocumentAppearance } from './app-shell/appearance/use-document-appearance'
import { useFloatingWorkspacePanel } from './components/floating-terminal/workspace/use-floating-workspace-panel'
import { useGlobalKeybindings } from './hooks/app-commands/use-global-keybindings'
import { useOnboardingAndFeatureTips } from './app-shell/startup/use-onboarding-and-feature-tips'
import { usePersistedUIWriter } from './app-shell/storage/use-persisted-ui-writer'
import { useRuntimeGraphSync } from './runtime/sync-runtime-graph/use-runtime-graph-sync'
import { useWindowVisibilityEffects } from './app-shell/chrome/use-window-visibility-effects'
import { SpaceWindowStatePublisher } from './components/workspace-space/SpaceWindowStatePublisher'
import { PlainSshTerminalPanels } from './components/plain-ssh-terminal/PlainSshTerminalPanels'
import { PluginShotReplayMount } from './components/plugins/view/PluginShotReplayMount'
import { AddToChatPointMenuHost } from './components/native-chat/selection-quotes/AddToChatPointMenuHost'
import { installActiveWorktreeRemovalSuccessor } from './lib/workspace/activation/active-worktree-removal-successor'
import { isManagedAuthBlocked } from '../../shared/knotport-profiles/knotport-managed-auth-gate'
import { ManagedSignInGate } from './components/knotport-profiles/ManagedSignInGate'
import { useAppStore } from './store'

// Only the macOS desktop app has a Dock badge.
const showsDockBadge = isMac && isLocalDesktopHost()

function OwnerSessionServices(): null {
  useEffect(startNativeChatDraftLoad, [])
  useEffect(() => void runWslMoveRendererStoreRewrites(), [])
  useEffect(() => void runWslDriveUncRendererStoreRewrites(), [])
  useAppSessionPersistence()
  useRuntimeGraphSync()
  usePersistedUIWriter()
  return null
}

function App(): React.JSX.Element {
  const chrome = useAppChromeLayout()
  const stage = useSpatialBudget(chrome)
  const layout = { ...chrome, rightSidebarOpen: stage.rightSidebarOpen }
  const tilingWindowMode = useAppStore(
    (s) => supportsLinuxTilingWindowMode && s.settings?.linuxTilingWindowMode === true
  )
  const managedAuthBlocked = useAppStore(
    (s) =>
      isManagedAuthBlocked(s.knotportProfileAuthStatus) ||
      (window.api.knotportProfiles?.initialManagedDevice === true &&
        s.knotportProfileAuthStatus === null)
  )
  const windowControlsWidth = tilingWindowMode ? '46px' : WINDOW_CONTROLS_WIDTH
  const compactWorkspaceChrome = tilingWindowMode && layout.workspaceChromeActive
  const windowControlsHeight = compactWorkspaceChrome
    ? 'var(--workspace-tab-row-height)'
    : WINDOW_CONTROLS_HEIGHT
  const layoutStyle: React.CSSProperties & Record<`--${string}`, string> = {
    '--collapsed-sidebar-header-width': `${layout.collapsedSidebarHeaderWidth}px`,
    ...(compactWorkspaceChrome && { '--app-header-height': windowControlsHeight })
  }
  const floatingWorkspace = useFloatingWorkspacePanel()
  const onboardingGate = useOnboardingAndFeatureTips()
  const attached = window.api?.app?.attachedDesktop === true

  useAppShellServices()
  useAppStartupHydration(onboardingGate.applyStartupOnboardingState)
  useDocumentAppearance()
  useWindowVisibilityEffects()
  useGlobalKeybindings({ layout, floatingWorkspace })
  // App owns active-selection removal; the Space window only mirrors selection.
  useEffect(() => installActiveWorktreeRemovalSuccessor(), [])

  // Portaled sheets/dialogs live outside .app-layout and need root offsets to clear Windows/Linux controls.
  useLayoutEffect(() => {
    const root = document.documentElement.style
    root.setProperty('--window-controls-width', windowControlsWidth)
    root.setProperty('--window-controls-height', windowControlsHeight)
    root.setProperty('--mac-traffic-lights-width', MAC_TRAFFIC_LIGHTS_WIDTH)
  }, [windowControlsHeight, windowControlsWidth])

  const { cancelReturnFocusFrame } = floatingWorkspace
  const setAppRootNode = useCallback(
    (node: HTMLDivElement | null): void => {
      // Cancel chrome cleanup work when the App root unmounts.
      if (!node) {
        cancelReturnFocusFrame()
      }
    },
    [cancelReturnFocusFrame]
  )

  return (
    <div
      ref={setAppRootNode}
      className="app-layout"
      data-linux-tiling-window-mode={tilingWindowMode || undefined}
      style={layoutStyle}
    >
      {!attached && <OwnerSessionServices />}
      <TooltipProvider>
        {managedAuthBlocked ? (
          <ManagedSignInGate />
        ) : (
          <>
            <ConfirmationDialogProvider>
              <BrowserPagePrompts />
              <BrowserFilePreviewPopup />
              <AddToChatPointMenuHost />
              <LinkRoutingPreferenceDialogProvider>
                {!attached && <DefaultBotStartup />}
                {!attached && !onboardingGate.shouldRender && import.meta.env.MODE !== 'test' && (
                  <ComputerUseStartup />
                )}
                {!attached && <AppBackgroundServices />}
                <MessageUnreadSync />
                {/* The one unread Activity projection the rail's bell, the Dock and the inbox share. */}
                <ActivityUnreadProjectionHost />
                {showsDockBadge && <UnreadDockBadgeSync />}
                {!attached && <SpaceWindowStatePublisher />}
                <StartSetupContext.Provider value={attached ? null : onboardingGate.startSetup}>
                  <StageContext value={stage}>
                    <AppWorkspaceShell layout={layout} floatingWorkspace={floatingWorkspace} />
                  </StageContext>
                  <AppRootSurfaces
                    floatingWorkspace={floatingWorkspace}
                    onboardingGate={onboardingGate}
                  />
                </StartSetupContext.Provider>
                <BrowserWebAuthnAccountDialog />
                <BrowserExtensionInstallDialog />
              </LinkRoutingPreferenceDialogProvider>
            </ConfirmationDialogProvider>
            <PlainSshTerminalPanels />
            <PluginShotReplayMount />
            <PluginUpdateReviewHost />
          </>
        )}
        {createPortal(
          <Toaster closeButton toastOptions={{ className: 'font-sans text-sm' }} />,
          document.body
        )}
      </TooltipProvider>
      {!managedAuthBlocked && (
        <>
          <SkillFreshnessNudge />
          {/* One account-link confirm at a time, over whatever screen the owner is on. */}
          <WorktreeBaseFallbackDialog />
          <AccountSwitchDialog agent="claude" />
          <AccountSwitchDialog agent="antigravity" />
          <PinnedTabCloseDialog />
          <RunningTerminalCloseDialog />
        </>
      )}
      {/* Electron drag hit-testing follows DOM order, ignoring z-index; render controls last to keep them clickable. */}
      {hasCustomTitleBar && <WindowControls closeOnly={tilingWindowMode} />}
    </div>
  )
}

export default App
