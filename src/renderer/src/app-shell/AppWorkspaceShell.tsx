import { StageContext } from './stage/stage-context'
import { memo, useContext, Suspense, useCallback, useEffect, useRef } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { scheduleIdleAppPagePreload } from './preload-rail-pages'
import { TaskPageHost } from './TaskPageHost'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { usePluginViewCaptureStore } from '@/store/plugins/capture/plugin-view-capture'
import { useBotShareReceiveRequest } from '@/components/bots/sharing/bot-share-receive-open'
import { useUcpDeepLinkRequest } from '@/lib/ucp-deep-link'
import type { ResolvedResource } from '../../../shared/ucp/ucp-wire'
import { useHandToBotRequest } from '@/components/bots/hand-to-bot/hand-to-bot-open'
import { SlackSetupMount } from '@/components/bots/slack/SlackSetupMount'
import { pendingCreationOpensNativeChat } from '@/lib/workspace/creation/pending-worktree-creation'
import { showsFloatingRightSidebarToggle } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import Sidebar from '../components/sidebar/index'
import { AppStatusBar } from './AppStatusBar'
import { useCollapsedSidebarHeaderWidth } from './chrome/collapsed-sidebar-header-width'
import { AppRail } from '../components/app-rail/AppRail'
import { selectWorkspaceListOpen } from '../components/app-rail/app-rail-layout'
import Settings from '../components/settings/Settings'
import RightSidebar from '../components/right-sidebar/RightSidebar'
import { SharedBotPendingPage } from '../components/bots/SharedBotPendingPage'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import { DelayedPageFallback } from '@/components/ui/Skeleton'
import { FloatingTerminalToggleButton } from '../components/floating-terminal/trigger/FloatingTerminalToggleButton'
import { TerminalWorkbenchContainer } from '../components/terminal/workbench/TerminalWorkbenchContainer'
import { ConversationPageSkeleton } from '../components/conversations/ConversationPageSkeleton'
import {
  ContactChatPage,
  UnifiedGroupChatPage
} from '../components/conversations/conversation-page-preload'
import type { VirtualizedScrollAnchor } from '../lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { TitlebarLeftControls } from './chrome/TitlebarLeftControls'
import { useSidebarFoldMotion } from './chrome/use-sidebar-fold-motion'
import { AppShellLeftColumn } from './chrome/AppShellLeftColumn'
import { useRailPageFocusRecovery } from './chrome/use-rail-page-focus-recovery'
import { RightSidebarToggle } from './chrome/RightSidebarToggle'
import { TitlebarMainStrip } from './chrome/TitlebarMainStrip'
import type { AppChromeLayout } from './chrome/use-app-chrome-layout'
import type { FloatingWorkspacePanelState } from '../components/floating-terminal/workspace/use-floating-workspace-panel'

// Skips the shell render each workspace switch causes; its props only change on toggle.
const MemoFloatingTerminalToggleButton = memo(FloatingTerminalToggleButton)

const AutomationsPage = lazy(() => import('../components/automations/AutomationsPage'))
const SkillsPage = lazy(() => import('../components/skills/SkillsPage'))
const ArtifactsPage = lazy(() => import('../components/artifacts/ArtifactsPage'))
const Terminal = lazy(() => import('../components/terminal/workbench/Terminal'))
const Landing = lazy(() => import('../components/onboarding/landing/Landing'))
const WorktreeCreationPanel = lazy(
  () => import('../components/worktree-creation/WorktreeCreationPanel')
)
const PendingNativeChatCreation = lazy(
  () => import('../components/worktree-creation/PendingNativeChatCreation')
)
const ActivityPrototypePage = lazy(() => import('../components/activity/ActivityPrototypePage'))
const WorkspaceSpacePage = lazy(() => import('../components/workspace-space/WorkspaceSpacePage'))
const HandToBotFlow = lazy(() =>
  import('../components/bots/hand-to-bot/HandToBotFlow').then((module) => ({
    default: module.HandToBotFlow
  }))
)
const BotTemplatesDialog = lazy(() => import('../components/bots/templates/BotTemplatesDialog'))
const BotShareReceiveFlow = lazy(() =>
  import('../components/bots/sharing/BotShareReceiveFlow').then((module) => ({
    default: module.BotShareReceiveFlow
  }))
)
const UcpResourceInspectorDialog = lazy(() =>
  import('../components/ucp/UcpResourceInspectorDialog').then((module) => ({
    default: module.UcpResourceInspectorDialog
  }))
)
const GitHubInstallMount = lazy(() =>
  import('../components/bots/github/GitHubInstallMount').then((module) => ({
    default: module.GitHubInstallMount
  }))
)

type WorktreeSidebarScrollRefs = {
  scrollOffsetRef: React.MutableRefObject<number>
  scrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
}

function WorktreeSidebar({
  layout,
  scrollRefs
}: {
  layout: AppChromeLayout
  scrollRefs: WorktreeSidebarScrollRefs
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="sidebar.worktrees"
      surface="sidebar"
      resetKey={layout.activeView}
      title={t('auto.App.1468601e7b', 'The workspace list hit an error.')}
      description={
        layout.leftTitlebarChromeLayout.shouldMount
          ? t(
              'auto.App.bdc71dddc9',
              'The active workspace remains open. Retry the list or switch views.'
            )
          : t(
              'auto.App.cba0fafda5',
              'The active page remains open. Retry the list or switch views.'
            )
      }
    >
      <Sidebar
        worktreeScrollOffsetRef={scrollRefs.scrollOffsetRef}
        worktreeScrollAnchorRef={scrollRefs.scrollAnchorRef}
      />
    </RecoverableRenderErrorBoundary>
  )
}

// A chat-bound creation shows the chat itself, usable before its worktree exists.
function PendingCreationSurface(props: {
  creationId: string
  reserveCollapsedSidebarHeaderSpace: boolean
}): React.JSX.Element {
  const opensChat = useAppStore((s) => {
    const entry = s.pendingWorktreeCreations[props.creationId]
    return entry ? pendingCreationOpensNativeChat(entry) : false
  })
  return opensChat ? <PendingNativeChatCreation {...props} /> : <WorktreeCreationPanel {...props} />
}

function BotShareReceiveMount(): React.JSX.Element | null {
  const request = useBotShareReceiveRequest()
  return request ? (
    <Suspense fallback={null}>
      <BotShareReceiveFlow key={request.key} request={request} />
    </Suspense>
  ) : null
}

// Loaded on press, like the dialog itself, so the shell does not carry the Bot handoff.
const startBotWithResolvedResource = (resolved: ResolvedResource): Promise<void> =>
  import('../components/ucp/ucp-bot-handoff').then((module) =>
    module.startBotWithResolvedResource(resolved)
  )

function UcpResourceInspectorMount(): React.JSX.Element | null {
  const request = useUcpDeepLinkRequest()
  return request ? (
    <Suspense fallback={null}>
      <UcpResourceInspectorDialog
        key={request.key}
        open
        target={request.target}
        onStartWithBot={startBotWithResolvedResource}
      />
    </Suspense>
  ) : null
}

function BotTemplatesMount(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'bot-templates')
  return open ? (
    <Suspense fallback={null}>
      <BotTemplatesDialog />
    </Suspense>
  ) : null
}

function HandToBotMount(): React.JSX.Element | null {
  const request = useHandToBotRequest()
  return request ? (
    <Suspense fallback={null}>
      <HandToBotFlow key={request.key} request={request} />
    </Suspense>
  ) : null
}

function ActivePage({ layout }: { layout: AppChromeLayout }): React.JSX.Element {
  const { activeView, hasActiveWorktree, activePendingCreationId, creationLayoutActive } = layout
  return (
    <>
      {activeView === 'settings' ? <Settings /> : null}
      {activeView === 'skills' ? <SkillsPage /> : null}
      {activeView === 'artifacts' ? <ArtifactsPage /> : null}
      {activeView === 'automations' ? <AutomationsPage /> : null}
      {activeView === 'activity' ? <ActivityPrototypePage /> : null}
      {activeView === 'space' ? <WorkspaceSpacePage /> : null}
      {activeView === 'contact-chat' ? (
        <Suspense fallback={<ConversationPageSkeleton />}>
          <ContactChatPage />
        </Suspense>
      ) : null}
      {activeView === 'group-chat' ? (
        <Suspense fallback={<ConversationPageSkeleton />}>
          <UnifiedGroupChatPage />
        </Suspense>
      ) : null}
      <BotShareReceiveMount />
      <UcpResourceInspectorMount />
      <BotTemplatesMount />
      <HandToBotMount />
      <SlackSetupMount />
      <Suspense fallback={null}>
        <GitHubInstallMount />
      </Suspense>
      {activeView === 'terminal' && creationLayoutActive && activePendingCreationId ? (
        <PendingCreationSurface
          creationId={activePendingCreationId}
          reserveCollapsedSidebarHeaderSpace={layout.leftTitlebarChromeLayout.isFloating}
        />
      ) : null}
      {activeView === 'terminal' && !hasActiveWorktree && !creationLayoutActive ? (
        <Landing />
      ) : null}
    </>
  )
}

/** The rail answers a toggle at once, while the page beside it may still be moving. */
function ShellRail(props: {
  showSidebar: boolean
  style: AppChromeLayout['leftSidebarStyle']
}): React.JSX.Element {
  const listOpen = useAppStore(selectWorkspaceListOpen)
  return <AppRail listVisible={props.showSidebar && listOpen} style={props.style} />
}

export function AppWorkspaceShell(props: {
  layout: AppChromeLayout
  floatingWorkspace: FloatingWorkspacePanelState
}): React.JSX.Element {
  const t = useTranslate()
  const { layout, floatingWorkspace } = props
  const stage = useContext(StageContext)
  const collapsedHeaderWidth = useCollapsedSidebarHeaderWidth()
  const titlebarLeftControls = <TitlebarLeftControls layout={layout} />
  const pageColumnRef = useRef<HTMLDivElement | null>(null)
  useRailPageFocusRecovery(pageColumnRef)
  const frameRef = useRef<HTMLDivElement | null>(null)
  useSidebarFoldMotion(frameRef)
  useEffect(() => scheduleIdleAppPagePreload(), [])
  const titlebarMainStrip = <TitlebarMainStrip layout={layout} />
  // Keep scroll memory above sidebar view remounts to preserve list position.
  const scrollOffsetRef = useRef(0)
  const scrollAnchorRef = useRef<VirtualizedScrollAnchor>(null)
  const sidebarScrollRefs = { scrollOffsetRef, scrollAnchorRef }
  const { setOpenWithFocus } = floatingWorkspace
  // `knotport plugin shot` captures the right sidebar, which the parked launcher floats over.
  const capturingPluginShot = usePluginViewCaptureStore((s) => s.capturing)
  const toggleFloatingWorkspace = useCallback(
    () => setOpenWithFocus((open) => !open),
    [setOpenWithFocus]
  )

  // With a titlebar above, the content column starts at the pane panel's top edge (main.css [data-shell-card-top]).
  const contentStartsAtCardTop = !layout.leftTitlebarChromeLayout.shouldMount
  const settingsActive = layout.activeView === 'settings'
  return (
    // Avoid active-worktree reset keys that remount whole surfaces during wake.
    <RecoverableRenderErrorBoundary
      boundaryId="app.workspace-shell"
      surface="workspace-shell"
      resetKey={layout.activeView}
      title={t('auto.App.df1d56bf87', 'The workspace shell hit an error.')}
      description={t(
        'auto.App.8504ddf267',
        'The app is still running. Retry the shell or use the menu to report the crash details.'
      )}
    >
      {/* The frame paints the window's glass; the content column and the right sidebar are cards on it
          (main.css [data-shell-card]). */}
      <div
        ref={frameRef}
        className="app-shell-frame flex flex-row flex-1 min-h-0 overflow-hidden"
        data-shell-card=""
        data-peek-open={stage?.mode === 'peek' ? '' : undefined}
      >
        {/* Keep the non-workspace titlebar from spanning the right sidebar. */}
        <div className="flex flex-col flex-1 min-w-0 min-h-0">
          {/* Workspace tab groups reach the top; other pages retain the titlebar. */}
          {!layout.leftTitlebarChromeLayout.shouldMount ? (
            <div className="titlebar">
              <div
                className="flex items-center shrink-0 mr-2"
                // Why: a rail page lays the left segment out as Workspaces does for the saved state, so the rest of the
                // row keeps its x across the switch; untinted, because the list itself is not on screen.
                style={
                  layout.railPageKeepsListWidth
                    ? {
                        width: layout.appRailWidth + layout.sidebarWidth,
                        alignSelf: 'stretch',
                        marginRight: 0
                      }
                    : undefined
                }
              >
                {titlebarLeftControls}
              </div>
              {titlebarMainStrip}
            </div>
          ) : null}
          <div className="flex flex-row flex-1 min-h-0 overflow-hidden">
            <AppShellLeftColumn
              layout={layout}
              titlebarLeftControls={titlebarLeftControls}
              rail={<ShellRail showSidebar={layout.showSidebar} style={layout.leftSidebarStyle} />}
              list={<WorktreeSidebar layout={layout} scrollRefs={sidebarScrollRefs} />}
              statusBar={<AppStatusBar floatingTerminalOpen={floatingWorkspace.open} />}
            />
            <div
              className="flex flex-col flex-1 min-w-0 min-h-0"
              data-workspace-shell-content=""
              data-shell-card-top={contentStartsAtCardTop ? '' : undefined}
              data-shell-content-settings={settingsActive ? '' : undefined}
            >
              <div data-shell-card-cap="" aria-hidden="true" />
              {/* Every page sits under the top bar; window controls and board sheets rely on it. */}
              {layout.stackedLayoutActive ? (
                <div className="titlebar relative z-1" data-tab-strip-band="glass">
                  {/* Room for the floating header, outside the bar's drag area so its buttons stay clickable. */}
                  <div
                    data-collapsed-header-room=""
                    className="shrink-0 self-stretch [-webkit-app-region:no-drag]"
                    style={{
                      width: layout.sidebarOpen ? 0 : collapsedHeaderWidth
                    }}
                  />
                  {titlebarMainStrip}
                </div>
              ) : null}
              {/* Why: overflow-clip (not hidden) so focus or scrollIntoView can't scroll the frame and expose a strip below the page. */}
              <div
                className="relative flex flex-1 min-w-0 min-h-0 overflow-clip"
                data-shell-page-frame={
                  contentStartsAtCardTop || layout.stackedLayoutActive ? 'card' : 'strips'
                }
              >
                {/* Match the open sidebar header’s alignment to prevent toggle jitter. */}
                {showsFloatingRightSidebarToggle(layout) && (
                  <div
                    className="absolute top-0 z-10 flex h-(--app-header-height) items-center pt-1"
                    style={
                      {
                        // Why: --window-controls-width keeps the toggle clear of the fixed window-controls overlay (138px on custom chrome, 0px otherwise); no internal spacer — one would cover the pane-actions Ellipsis button with an unclickable div.
                        right: 'var(--window-controls-width)',
                        WebkitAppRegion: 'no-drag'
                      } as React.CSSProperties
                    }
                  >
                    <RightSidebarToggle />
                  </div>
                )}
                <div
                  ref={pageColumnRef}
                  data-app-page-column=""
                  className="relative flex flex-1 min-w-0 min-h-0 flex-col"
                >
                  {layout.shouldMountTerminalWorkbench ? (
                    <TerminalWorkbenchContainer isVisible={layout.terminalWorkbenchVisible}>
                      <Suspense fallback={null}>
                        <RecoverableRenderErrorBoundary
                          boundaryId="terminal.workbench"
                          surface="terminal-workbench"
                          resetKey="terminal"
                          title={t('auto.App.5a9519aef0', 'The workspace workbench hit an error.')}
                          description={t(
                            'auto.App.98d4ea2823',
                            'Terminal, browser, or editor rendering failed in this workspace. Retry to remount it.'
                          )}
                        >
                          <Terminal />
                        </RecoverableRenderErrorBoundary>
                      </Suspense>
                    </TerminalWorkbenchContainer>
                  ) : null}
                  <TaskPageHost isActive={layout.activeView === 'tasks'} />
                  <Suspense fallback={<DelayedPageFallback />}>
                    <RecoverableRenderErrorBoundary
                      boundaryId={`page.${layout.activeView}`}
                      surface="page"
                      resetKey={layout.activeView}
                      title={t('auto.App.b7a714db1e', 'This page hit an error.')}
                      description={t(
                        'auto.App.03a14f6b5b',
                        'Retry the page or navigate to another Knotport surface.'
                      )}
                    >
                      <ActivePage layout={layout} />
                    </RecoverableRenderErrorBoundary>
                  </Suspense>
                  <SharedBotPendingPage />
                </div>
                {floatingWorkspace.showToggleButton && !capturingPluginShot ? (
                  <MemoFloatingTerminalToggleButton
                    open={floatingWorkspace.open}
                    onToggle={toggleFloatingWorkspace}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
        {/* Retain the shell for stable layout while heavy panels disconnect; tasks can unmount it. */}
        {layout.showRightSidebarControls ? (
          <RecoverableRenderErrorBoundary
            boundaryId="right-sidebar"
            surface="right-sidebar"
            resetKey={
              layout.rightSidebarTab === 'explorer'
                ? `${layout.rightSidebarTab}:${layout.rightSidebarExplorerView}`
                : layout.rightSidebarTab
            }
            title={t('auto.App.ed6b168d00', 'The right sidebar hit an error.')}
            description={t(
              'auto.App.8d1e160ed1',
              'Retry the sidebar or switch tabs to reload this surface.'
            )}
          >
            <RightSidebar />
          </RecoverableRenderErrorBoundary>
        ) : null}
      </div>
    </RecoverableRenderErrorBoundary>
  )
}
