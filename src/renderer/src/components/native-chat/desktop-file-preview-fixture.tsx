import { BrowserFilePreviewPopup } from '@/components/browser-pane/file-popup/BrowserFilePreviewPopup'
import { makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { defineFixture, type ComponentFixture } from '../../component-fixtures/component-fixture'
import { ChatWorkspaceFixture } from './ChatWorkspaceFixture'

export const fixtureReportPath = '/fixture-reports/Memory-Prompt-RE.pdf'

export function defineDesktopFilePreviewFixture(
  base: ComponentFixture,
  tab: Tab,
  setup: () => void,
  showItem: () => void
): ComponentFixture {
  const workspaceId = tab.worktreeId
  const recentChatTabs = ['Memory review', 'Launch follow-up'].map((label, index) => ({
    ...tab,
    id: `preview-fixture-chat-${index}`,
    entityId: `preview-fixture-session-${index}`,
    label,
    customTitle: label,
    isPinned: false
  }))

  return defineFixture({
    ...base,
    store: {
      ...base.store,
      rightSidebarWidth: 380,
      groupsByWorktree: {
        [workspaceId]: [
          makeTabGroup({
            id: tab.groupId,
            worktreeId: workspaceId,
            activeTabId: tab.id,
            tabOrder: [tab.id, ...recentChatTabs.map(({ id }) => id)]
          })
        ]
      },
      unifiedTabsByWorktree: { [workspaceId]: [tab, ...recentChatTabs] }
    },
    setup: () => {
      setup()
      const fs = window.api.fs
      Reflect.set(window.api, 'fs', {
        ...fs,
        stat: async (args: Parameters<typeof fs.stat>[0]) =>
          args.filePath === fixtureReportPath
            ? { isDirectory: false, mtime: 1, size: 5120 }
            : fs.stat(args),
        readFile: async (args: Parameters<typeof fs.readFile>[0]) => {
          if (args.filePath !== fixtureReportPath) {
            return fs.readFile(args)
          }
          const response = await fetch('/fixture-memory-report.pdf')
          if (!response.ok) {
            throw new Error('Missing synthetic report fixture')
          }
          return { content: await response.text(), isBinary: true }
        }
      })
      showItem()
    },
    render: () => (
      <>
        <ChatWorkspaceFixture />
        <BrowserFilePreviewPopup />
      </>
    )
  })
}
