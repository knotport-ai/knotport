// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { buildBotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { chat, worker } from './bot-sidebar-entry-fixture'
import { useBotSidebarExtraWorkspaces } from './use-bot-sidebar-extra-workspaces'

const initial = useAppStore.getInitialState()
afterEach(() => useAppStore.setState(initial, true))

it("lists a worker's own folder until it is archived, and the worker once either way", () => {
  const bot = makeTestBot({ id: 'builder', folderWorkspaceId: 'home' })
  const folder = makeFolderWorkspace({ id: 'worker-folder', name: 'Check the menu' })
  const id = folderWorkspaceKey(folder.id)
  const listed = (isArchived: boolean) => {
    useAppStore.setState({ folderWorkspaces: [{ ...folder, isArchived }] })
    const one = { ...worker('menu', isArchived ? 'done' : 'running'), worktreeId: id }
    const read = chat('home-chat', 'Home Chat', 'home', {
      [isArchived ? 'finished' : 'running']: [one]
    })
    const tree = { chats: [read], workspaceChats: { [id]: read.chatId } }
    const { result, unmount } = renderHook(() => useBotSidebarExtraWorkspaces(bot, [], tree))
    const [view] = buildBotSidebarTree({
      ...tree,
      workspaces: result.current,
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: null
    }).chats
    unmount()
    return { lines: view!.lines.map((line) => line.id), workers: view!.workers }
  }
  expect(listed(false)).toEqual({ lines: [id], workers: [] })
  expect(listed(true)).toEqual({ lines: [], workers: [expect.objectContaining({ state: 'done' })] })
})
