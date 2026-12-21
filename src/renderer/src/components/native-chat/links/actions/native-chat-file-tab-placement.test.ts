// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab, makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { statUserOpenedPath } from '@/lib/files/access/user-opened-local-path'
import {
  openNativeChatEditDraft,
  readNativeChatComposerDraft
} from '../../drafts/native-chat-composer-draft-store'
import {
  readNativeChatViewMemory,
  releaseNativeChatViewTabs,
  writeNativeChatViewMemory
} from '../../pane/ownership/native-chat-view-memory'
import { useNativeChatExplicitFileOpener } from './use-native-chat-file-link-click'

vi.mock('../../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  KNOTPORT_LAYOUT_OWNER_IS_MAIN: false
}))
vi.mock('@/lib/files/access/user-opened-local-path', () => ({
  statUserOpenedPath: vi.fn()
}))

const FOLDER = makeFolderWorkspace({
  id: 'release-bot',
  folderPath: '/workspace/release-bot',
  executionHostId: 'local'
})
const WT = folderWorkspaceKey(FOLDER.id)
const GROUP = 'release-bot-main'
const CHAT = 'release-bot-home'
const state = useAppStore.getState
const group = () => state().groupsByWorktree[WT][0]!
const tabs = () => state().unifiedTabsByWorktree[WT]
const view = { tabId: CHAT, worktreeId: WT, conversation: 'local:release-bot-session' }
const scrollKey = 'reading-position:transcript'
const position = { messageId: 'review-notes', offset: 36 }

function useFileOpener() {
  return useNativeChatExplicitFileOpener({
    worktreeId: WT,
    worktreePath: FOLDER.folderPath,
    runtimeEnvironmentId: null,
    sourceTabId: CHAT
  })
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WT,
    folderWorkspaces: [FOLDER],
    layoutByWorktree: { [WT]: { type: 'leaf', groupId: GROUP } },
    groupsByWorktree: {
      [WT]: [makeTabGroup({ id: GROUP, worktreeId: WT, activeTabId: CHAT, tabOrder: [CHAT] })]
    },
    activeGroupIdByWorktree: { [WT]: GROUP },
    unifiedTabsByWorktree: {
      [WT]: [
        makeStructuredChatTab({
          id: CHAT,
          entityId: 'release-bot-session',
          worktreeId: WT,
          groupId: GROUP,
          executionHostId: 'local'
        })
      ]
    }
  })
  vi.mocked(statUserOpenedPath).mockResolvedValue({ isDirectory: false, escapesWorktree: false })
})

afterEach(() => {
  cleanup()
  releaseNativeChatViewTabs([CHAT])
  vi.unstubAllGlobals()
})

describe('Explicit Bot chat file tabs', () => {
  it.each([
    ['Personal-Agent-RE.pdf', 'editor'],
    ['notes.md', 'markdown-preview'],
    ['render.ts', 'editor'],
    ['diagram.png', 'editor']
  ] as const)('opens and reuses %s beside the chat and Browser tabs', async (name, destination) => {
    const draftScope = `agent-session:${name}`
    openNativeChatEditDraft(draftScope, { text: 'Review the attachment', images: [] })
    writeNativeChatViewMemory(view, scrollKey, position, 16)
    const browser = state().createBrowserTab(WT, 'about:blank', { targetGroupId: GROUP })
    state().activateTab(CHAT)
    const { result } = renderHook(useFileOpener)
    const open = () => result.current!.open(`file://${FOLDER.folderPath}/${name}`, { destination })
    await act(async () => open())
    await waitFor(() => expect(tabs()).toHaveLength(3))
    const file = tabs().find((tab) => tab.contentType === 'editor')!
    expect(tabs().find((tab) => tab.entityId === browser.id)?.groupId).toBe(GROUP)
    expect(file.groupId).toBe(GROUP)
    expect(state().layoutByWorktree[WT]).toEqual({ type: 'leaf', groupId: GROUP })
    expect(group().activeTabId).toBe(file.id)

    act(() => state().activateTab(CHAT))
    await act(async () => open())
    expect(tabs().map((tab) => tab.id)).toEqual([CHAT, expect.any(String), file.id])
    expect(group().activeTabId).toBe(file.id)
    act(() => state().closeUnifiedTab(file.id))
    expect(group().activeTabId).toBe(CHAT)
    expect(readNativeChatComposerDraft(draftScope)?.text).toBe('Review the attachment')
    expect(readNativeChatViewMemory(view, scrollKey)).toEqual(position)
  })

  it('focuses an HTML file in the same tab strip and reuses its browser tab', async () => {
    const { result } = renderHook(useFileOpener)
    const open = () => result.current!.open('report.html', { destination: 'knotport-browser' })
    await act(async () => open())
    await waitFor(() => expect(group().activeTabId).not.toBe(CHAT))
    const file = tabs().find((tab) => tab.contentType === 'browser')!
    expect(file.groupId).toBe(GROUP)
    expect(state().layoutByWorktree[WT]).toEqual({ type: 'leaf', groupId: GROUP })

    act(() => state().activateTab(CHAT))
    await act(async () => open())
    await waitFor(() => expect(group().activeTabId).toBe(file.id))
    expect(tabs().map((tab) => tab.id)).toEqual([CHAT, file.id])
    act(() => state().closeUnifiedTab(file.id))
    expect(group().activeTabId).toBe(CHAT)
  })

  it('opens Markdown through the workspace editor action as a tab in the focused chat group', () => {
    state().openFile({
      worktreeId: WT,
      filePath: `${FOLDER.folderPath}/notes.md`,
      relativePath: 'notes.md',
      language: 'markdown',
      runtimeEnvironmentId: null,
      mode: 'edit'
    })
    const file = tabs().find((tab) => tab.contentType === 'editor')!
    expect(file.groupId).toBe(GROUP)
    expect(group().activeTabId).toBe(file.id)
    expect(state().layoutByWorktree[WT]).toEqual({ type: 'leaf', groupId: GROUP })
  })

  it('keeps explicit split creation available', () => {
    state().openMarkdownPreview(
      {
        worktreeId: WT,
        filePath: `${FOLDER.folderPath}/notes.md`,
        relativePath: 'notes.md',
        language: 'markdown',
        runtimeEnvironmentId: null
      },
      {
        split: { sourceGroupId: GROUP, splitDirection: 'down' }
      }
    )
    expect(state().layoutByWorktree[WT]).toMatchObject({
      type: 'split',
      direction: 'vertical',
      first: { type: 'leaf', groupId: GROUP }
    })
    expect(tabs().find((tab) => tab.contentType === 'editor')?.groupId).not.toBe(GROUP)
    expect(group().activeTabId).toBe(CHAT)
  })
})
