import { useAppStore } from '@/store/index'
import { Suspense } from 'react'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { DelayedPageFallback } from '@/components/ui/DelayedPageFallback'
import { useTranslate } from '@/i18n/use-translate'
import { BotChatsSkeleton } from '../bots/BotChatsSkeleton'
import type { ActiveRightSidebarTab } from '../../../../shared/ui-chrome/ui-chrome-types'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import { ListeningFiles } from '../listening/ListeningFiles'
import FileExplorer from './file-explorer/panel/FileExplorer'
import SourceControl from './source-control/panel/SourceControl'
import BotActivityPanel from '../bots/BotActivityPanel'
import BotConnectorsPanel from '../bots/BotConnectorsPanel'
import BotChatsPanel from '../bots/BotChatsPanel'
import BotPeoplePanel from '../bots/people/BotPeoplePanel'
import ConversationHomeSidebarPanel from '../conversations/ConversationHomeSidebarPanel'
import ConversationFilesSidebarPanel from '../conversations/ConversationFilesSidebarPanel'

const FolderWorkspaceSourceControl = lazy(
  () => import('./folder-workspaces/FolderWorkspaceSourceControlPanel')
)
const ChecksPanel = lazy(() => import('./checks-panel/ChecksPanel'))
const ConversationBotsSidebarPanel = lazy(
  () => import('../conversations/bot-settings/ConversationBotsSidebarPanel')
)
const PortsPanel = lazy(() => import('./ports/PortsPanel'))
const AiVaultSidebarPanel = lazy(() => import('./ai-vault/panel/AiVaultSidebarPanel'))
const FolderWorkspaceWorktreesPanel = lazy(
  () => import('./folder-workspaces/FolderWorkspaceWorktreesPanel')
)
const FolderWorkspacePrChecksPanel = lazy(
  () => import('./hosted-review/folder-checks/FolderWorkspacePrChecksPanel')
)

type RightSidebarPanelContentProps = {
  effectiveTab: ActiveRightSidebarTab
  rightSidebarOpen: boolean
  focusVaultSearch: boolean
  onVaultSearchFocusHandled: () => void
}

export function RightSidebarPanelContent({
  effectiveTab,
  rightSidebarOpen,
  focusVaultSearch,
  onVaultSearchFocusHandled
}: RightSidebarPanelContentProps): React.JSX.Element {
  const t = useTranslate()
  const activeView = useAppStore((state) => state.activeView)
  const isConversationChat = activeView === 'contact-chat' || activeView === 'group-chat'
  const isFolderWorkspace = useAppStore((state) =>
    state.activeWorkspaceKey
      ? physicalWorkspaceOf(state.activeWorkspaceKey).startsWith('folder:')
      : false
  )
  return (
    <div
      // Every panel view shares the rail pages' S1 type and 28px controls.
      className="compact-type-scale flex min-h-0 flex-1 flex-col overflow-hidden"
      // Bot panel rows open their hover cards outside this rect's left edge, covering nothing in it.
      data-right-sidebar-panel=""
    >
      <RecoverableRenderErrorBoundary
        boundaryId={`right-sidebar.${effectiveTab}`}
        surface="right-sidebar"
        resetKey={effectiveTab}
        title={t('emptyState.rightSidebar.panelError', 'Couldn’t load this panel')}
        description={t('emptyState.nothingLost', 'Nothing was lost.')}
      >
        <Suspense
          fallback={
            effectiveTab === 'bot-chats' ? (
              <BotChatsSkeleton toolbar />
            ) : (
              <DelayedPageFallback className="[--rail-page-gutter:12px]" />
            )
          }
        >
          {effectiveTab === 'explorer' &&
            (isConversationChat ? (
              <ConversationFilesSidebarPanel />
            ) : (
              <>
                <ListeningFiles />
                <FileExplorer />
              </>
            ))}
          {effectiveTab === 'source-control' &&
            (isFolderWorkspace ? (
              rightSidebarOpen && <FolderWorkspaceSourceControl />
            ) : (
              <SourceControl />
            ))}
          {effectiveTab === 'checks' && <ChecksPanel />}
          {/* SSH forwarding needs raw ports.detect data absent from the workspace-scoped status popover. */}
          {effectiveTab === 'ports' && (
            <PortsPanel isVisible={rightSidebarOpen && effectiveTab === 'ports'} />
          )}
          {effectiveTab === 'vault' && (
            <AiVaultSidebarPanel
              focusSearch={focusVaultSearch}
              onFocusSearchHandled={onVaultSearchFocusHandled}
            />
          )}
          {effectiveTab === 'workspaces' && <FolderWorkspaceWorktreesPanel />}
          {effectiveTab === 'pr-checks' && (
            <FolderWorkspacePrChecksPanel
              isVisible={rightSidebarOpen && effectiveTab === 'pr-checks'}
            />
          )}
          {effectiveTab === 'bot-activity' &&
            (isConversationChat ? <ConversationHomeSidebarPanel /> : <BotActivityPanel />)}
          {effectiveTab === 'bot-connectors' && <BotConnectorsPanel />}
          {effectiveTab === 'bot-chats' && <BotChatsPanel />}
          {effectiveTab === 'bot-people' && <BotPeoplePanel />}
          {effectiveTab === 'conversation-bots' && isConversationChat && (
            <ConversationBotsSidebarPanel />
          )}
          {/* Plugin panels render in RetainedPluginPanels, which can keep one alive while hidden. */}
        </Suspense>
      </RecoverableRenderErrorBoundary>
    </div>
  )
}
