import { StageTabActions } from '@/app-shell/stage/StageTabActions'
import { StageContext } from '@/app-shell/stage/stage-context'
import { useContext as useStageContext, useCallback } from 'react'
import { useAppStore } from '../../../store/index'
import { useTabPaneSurface } from './use-tab-pane-surface'
import { useCollapsedSidebarHeaderWidth } from '@/app-shell/chrome/collapsed-sidebar-header-width'
import { trackFirstTabCardJoin } from '../../tab-bar/strip/first-tab-card-join'
import TabBar from '../../tab-bar/TabBar'
import { TabGroupStripActions } from './TabGroupStripActions'
import { useTabGroupWorkspaceModel } from '../workspace-model/useTabGroupWorkspaceModel'
import { closeTerminalTab } from '../../terminal/tab-lifecycle/terminal-tab-actions'
import { resolveGroupTabFromVisibleId } from '../workspace-model/tab-group-visible-id'
import type { HoveredTabInsertion } from '../drag/tab-insertion'
import {
  toVisibleTabType,
  type TabGroup
} from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ClientHostedBrowserRow } from '../../../../../shared/browser/client-hosting/client-hosted-browser-rows'
import { useClientHostedBrowserRows } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { resolveClientHostedBrowserRowStripGroupId } from '../../tab-bar/browser-tabs/client-hosted-browser-row-strip-placement'
import { holdTabStripPointerGestureUntilRelease } from '../../tab-bar/strip/tab-strip-pointer-gesture'

const EMPTY_GROUPS: readonly TabGroup[] = []
const EMPTY_CLIENT_HOSTED_ROWS: readonly ClientHostedBrowserRow[] = []

type TabGroupHeaderStripProps = {
  groupId: string
  worktreeId: string
  isFocused: boolean
  hasSplitGroups: boolean
  isTopEdge?: boolean
  stripOnGlass?: boolean
  reserveClosedExplorerToggleSpace: boolean
  reserveCollapsedSidebarHeaderSpace: boolean
  hoveredTabInsertion: HoveredTabInsertion | null
}

/** Visible tab-group strip; unmounted while the workspace is hidden so background title batches do zero strip work. */

const RIGHT_TITLEBAR_SPACER_STYLE: React.CSSProperties & { WebkitAppRegion: string } = {
  width: 'calc(40px + var(--window-controls-width, 0px))',
  WebkitAppRegion: 'no-drag'
}
export function TabGroupHeaderStrip({
  groupId,
  worktreeId,
  isFocused,
  hasSplitGroups,
  isTopEdge = true,
  stripOnGlass = false,
  reserveClosedExplorerToggleSpace,
  reserveCollapsedSidebarHeaderSpace,
  hoveredTabInsertion
}: TabGroupHeaderStripProps): React.JSX.Element {
  const savedOpen = useAppStore((state) => state.rightSidebarOpen)
  const stage = useStageContext(StageContext)
  const rightSidebarOpen = stage?.rightSidebarOpen ?? savedOpen
  const sidebarOpen = useAppStore((state) => state.sidebarOpen)
  const collapsedHeaderWidth = useCollapsedSidebarHeaderWidth()
  const lifted =
    stage?.worktreeId === worktreeId && stage.groupId === groupId && stage.mode === 'peek'
  const reserveRightTitlebarSpace = !lifted && reserveClosedExplorerToggleSpace && !rightSidebarOpen
  const model = useTabGroupWorkspaceModel({ groupId, worktreeId })
  const {
    activeTab,
    agentSessionItems,
    browserItems,
    commands,
    editorItems,
    tabBarOrder,
    terminalTabs
  } = model
  const paneSurface = useTabPaneSurface(activeTab)
  // Why: one strip owns the worktree's client-hosted rows, or every split repeats them.
  const ownsClientHostedRows = useAppStore(
    (state) =>
      resolveClientHostedBrowserRowStripGroupId(
        state.groupsByWorktree[worktreeId] ?? EMPTY_GROUPS
      ) === groupId
  )
  const worktreeClientHostedRows = useClientHostedBrowserRows(worktreeId)
  const clientHostedRows = ownsClientHostedRows
    ? worktreeClientHostedRows
    : EMPTY_CLIENT_HOSTED_ROWS

  const holdTabStripPointerGesture = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const targetWindow = event.currentTarget.ownerDocument.defaultView
    if (!targetWindow) {
      return
    }
    const target = event.target
    const revealsSelectedTab =
      event.button === 0 && target instanceof Element && Boolean(target.closest('[data-tab-id]'))
    holdTabStripPointerGestureUntilRelease(targetWindow, event.pointerId, revealsSelectedTab)
  }, [])

  return (
    <div
      className={`flex shrink-0 items-stretch ${isTopEdge ? 'h-(--app-header-height)' : 'h-(--split-tab-strip-height) [--tab-strip-height:var(--split-tab-strip-height)]'}`}
      data-tab-strip-band={stripOnGlass ? 'glass' : 'card'}
      style={paneSurface}
      data-tab-group-strip-id={groupId}
      data-worktree-id={worktreeId}
      onPointerDownCapture={holdTabStripPointerGesture}
    >
      {/* Why: app regions apply in DOM order, ignoring z-index, so the floating header's drag area and no-drag
          buttons only survive when this strip's drag surface starts after the spacer. */}
      {reserveCollapsedSidebarHeaderSpace ? (
        // Stays mounted so its width can follow the folding list (main.css [data-sidebar-folding]).
        <div
          data-collapsed-header-room=""
          className="shrink-0"
          style={{
            width: sidebarOpen ? 0 : collapsedHeaderWidth
          }}
        />
      ) : null}
      <div
        className="flex min-w-0 flex-1 items-stretch pr-1"
        data-terminal-focus-release-surface="true"
      >
        {/* Why: the tab-strip container excludes reserved spacers, so width rules see only shared room. */}
        <div
          ref={trackFirstTabCardJoin}
          data-tab-strip-row=""
          data-tab-strip-flush={reserveCollapsedSidebarHeaderSpace && sidebarOpen ? '' : undefined}
          className="@container/tab-strip group/tab-strip-row flex min-w-0 flex-1 items-stretch"
        >
          <div className="min-w-10 flex-1 h-full">
            <TabBar
              tabs={terminalTabs}
              activeTabId={
                activeTab?.contentType === 'terminal'
                  ? activeTab.entityId
                  : activeTab && toVisibleTabType(activeTab.contentType) === 'agent-session'
                    ? activeTab.id
                    : null
              }
              groupId={groupId}
              isFocused={hasSplitGroups && isFocused}
              onCloseSplitPane={hasSplitGroups ? commands.closeGroup : undefined}
              worktreeId={worktreeId}
              expandedPaneByTabId={model.expandedPaneByTabId}
              onActivate={commands.activateTerminal}
              onClose={(terminalId) => {
                const item = resolveGroupTabFromVisibleId(model.groupTabs, terminalId)
                if (
                  item?.contentType === 'terminal' ||
                  item?.contentType === 'agent-session' ||
                  item?.contentType === 'room'
                ) {
                  commands.closeItem(item.id)
                  return
                }
                closeTerminalTab(terminalId, { reason: 'user' })
              }}
              onCloseOthers={(visibleId) => {
                const item = resolveGroupTabFromVisibleId(model.groupTabs, visibleId)
                if (item) {
                  commands.closeOthers(item.id)
                }
              }}
              onCloseToRight={(visibleId) => {
                const item = resolveGroupTabFromVisibleId(model.groupTabs, visibleId)
                if (item) {
                  commands.closeToRight(item.id)
                }
              }}
              onCloseToLeft={(visibleId) => {
                const item = resolveGroupTabFromVisibleId(model.groupTabs, visibleId)
                if (item) {
                  commands.closeToLeft(item.id)
                }
              }}
              onNewTerminalTab={commands.newTerminalTab}
              onNewTerminalWithShell={commands.newTerminalWithShell}
              onNewBrowserTab={commands.newBrowserTab}
              onNewSimulatorTab={commands.newSimulatorTab}
              onOpenEntry={commands.openEntry}
              onNewFileTab={commands.newFileTab}
              onSetCustomTitle={commands.setTabCustomTitle}
              onSetTabColor={commands.setTabColor}
              onTogglePaneExpand={commands.toggleTerminalPaneExpand}
              editorFiles={editorItems}
              browserTabs={browserItems}
              clientHostedBrowserRows={clientHostedRows}
              groupActiveTabId={activeTab?.id ?? null}
              agentSessionTabs={agentSessionItems}
              activeFileId={
                activeTab && toVisibleTabType(activeTab.contentType) !== 'editor'
                  ? null
                  : activeTab?.id
              }
              activeBrowserTabId={activeTab?.contentType === 'browser' ? activeTab.entityId : null}
              activeSimulatorTabId={activeTab?.contentType === 'simulator' ? activeTab.id : null}
              activeTabType={activeTab ? toVisibleTabType(activeTab.contentType) : 'editor'}
              onActivateFile={commands.activateEditor}
              onCloseFile={commands.closeItem}
              onActivateBrowserTab={commands.activateBrowser}
              onActivateAgentSession={commands.activateAgentSession}
              onCloseBrowserTab={(browserTabId) => {
                const item = model.groupTabs.find(
                  (candidate) =>
                    candidate.entityId === browserTabId && candidate.contentType === 'browser'
                )
                if (item) {
                  commands.closeItem(item.id)
                }
              }}
              onDuplicateBrowserTab={commands.duplicateBrowserTab}
              onCloseAllFiles={commands.closeAllEditorTabsInGroup}
              onMakePreviewFilePermanent={(_fileId, tabId) => {
                if (!tabId) {
                  return
                }
                const item = model.groupTabs.find((candidate) => candidate.id === tabId)
                if (!item) {
                  return
                }
                commands.makePreviewFilePermanent(item.entityId, item.id)
              }}
              onPinFile={(_fileId, tabId) => {
                if (!tabId) {
                  return
                }
                const item = model.groupTabs.find((candidate) => candidate.id === tabId)
                if (!item) {
                  return
                }
                commands.pinFile(item.entityId, item.id)
              }}
              tabBarOrder={tabBarOrder}
              hoveredTabInsertion={hoveredTabInsertion}
            />
          </div>
          {/* Why: preserve a window-drag handle in narrow strips without clipping controls. */}
          {reserveClosedExplorerToggleSpace ? (
            <div className="workspace-tab-drag-handle w-30 min-w-0 @max-[420px]/tab-strip:w-10 @max-[203px]/tab-strip:hidden group-has-[[data-pinned-home-with-strip]]/tab-strip-row:@max-[243px]/tab-strip:hidden" />
          ) : null}
          {/* A full strip still leaves this much empty room to move the floating sheet by. */}
          {lifted ? <div className="w-10 shrink-0 self-stretch" data-peek-move-area="" /> : null}
          <TabGroupStripActions
            worktreeId={worktreeId}
            groupId={groupId}
            isFocused={isFocused}
            hasSplitGroups={hasSplitGroups}
            onCloseGroup={commands.closeGroup}
          />
          {stage?.worktreeId === worktreeId && stage.groupId ? (
            <StageTabActions stage={stage} groupId={groupId} active={activeTab} />
          ) : null}
        </div>
        {/* Why: this no-drag spacer keeps right-sidebar controls clickable. */}
        {reserveRightTitlebarSpace ? (
          <div className="shrink-0" style={RIGHT_TITLEBAR_SPACER_STYLE} />
        ) : null}
      </div>
    </div>
  )
}
