// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotGroupSidebarEntry } from './BotGroupSidebarEntry'

const rpcMocks = vi.hoisted(() => ({
  callBotGroupRpc: vi.fn(
    async (_host: unknown, method: string, params: Record<string, unknown>) => {
      if (method === 'bots.groups.deleteThread') {
        return {
          group: {
            ...GROUP,
            threads: GROUP.threads?.filter((thread) => thread.id !== params.threadId)
          }
        }
      }
      return { group: GROUP }
    }
  ),
  refreshBotHostGroups: vi.fn(async () => {})
}))

vi.mock('@/lib/bot-group-rpc', () => ({
  callBotGroupRpc: rpcMocks.callBotGroupRpc
}))

vi.mock('@/lib/bot-group-list', () => ({
  refreshBotHostGroups: rpcMocks.refreshBotHostGroups
}))

const HOME: FolderWorkspace = {
  id: 'folder-home',
  projectGroupId: 'pg-bots',
  name: 'Release crew',
  folderPath: '/tmp/release-crew',
  linkedTask: null,
  comment: '',
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 100,
  lastActivityAt: 100
}

const GROUP: BotGroup = {
  id: 'group-1',
  name: 'Release crew',
  hostId: 'local',
  revision: 1,
  folder: 'release-crew',
  folderWorkspaceId: 'folder-home',
  createdAt: 1,
  speaking: 'when_mentioned',
  members: [{ botId: 'bot-1', sessionId: 'bot-group-member-main' }],
  threads: [
    {
      id: 'thread-new',
      createdAt: 2,
      members: [{ botId: 'bot-1', sessionId: 'bot-group-member-t1' }]
    },
    {
      id: 'thread-named',
      createdAt: 3,
      title: 'Triage notes',
      members: [{ botId: 'bot-1', sessionId: 'bot-group-member-t2' }]
    }
  ]
}

beforeEach(() => {
  rpcMocks.callBotGroupRpc.mockClear()
  rpcMocks.refreshBotHostGroups.mockClear()
  const closeUnifiedTab = vi.fn()
  const worktreeKey = folderWorkspaceKey(GROUP.folderWorkspaceId)
  useAppStore.setState({
    unifiedTabsByWorktree: {
      [worktreeKey]: [
        {
          id: 'tab-thread-new',
          entityId: 'thread-new',
          contentType: 'room',
          groupId: 'g-1',
          worktreeId: worktreeKey,
          label: 'New thread',
          customLabel: null,
          color: null,
          sortOrder: 0,
          createdAt: 1
        }
      ]
    },
    closeUnifiedTab
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function renderGroupEntry() {
  return render(
    <TooltipProvider>
      <BotGroupSidebarEntry
        group={GROUP}
        home={HOME}
        members={[]}
        isActive={false}
        activeRoomId={null}
        onOpen={() => {}}
        onManageMembers={() => {}}
        onDelete={() => {}}
        dragHandle={false}
      />
    </TooltipProvider>
  )
}

describe('BotGroupSidebarEntry thread context menu', () => {
  it('shows Rename thread and Delete thread on New thread and named threads, and never on Main room', async () => {
    const { container } = renderGroupEntry()

    const mainRoom = container.querySelector('[data-bot-sidebar-chat="group-1"]')
    const newThread = container.querySelector('[data-bot-sidebar-chat="thread-new"]')
    const namedThread = container.querySelector('[data-bot-sidebar-chat="thread-named"]')
    expect(mainRoom).toBeTruthy()
    expect(newThread).toBeTruthy()
    expect(namedThread).toBeTruthy()

    // Right-clicking Main room does not open Rename thread or Delete thread.
    fireEvent.contextMenu(mainRoom!)
    expect(screen.queryByText('Delete thread')).toBeNull()
    expect(screen.queryByText('Rename thread')).toBeNull()

    // Right-clicking New thread opens both Rename thread and Delete thread.
    fireEvent.contextMenu(newThread!)
    expect(await screen.findByText('Rename thread')).toBeTruthy()
    const deleteItem = await screen.findByText('Delete thread')
    expect(deleteItem).toBeTruthy()

    // Deleting the thread calls bots.groups.deleteThread, closes its open tab, and refreshes groups.
    await act(async () => {
      fireEvent.click(deleteItem)
    })
    await waitFor(() => {
      expect(rpcMocks.callBotGroupRpc).toHaveBeenCalledWith(GROUP, 'bots.groups.deleteThread', {
        groupId: 'group-1',
        threadId: 'thread-new'
      })
    })
    expect(useAppStore.getState().closeUnifiedTab).toHaveBeenCalledWith('tab-thread-new')
    expect(rpcMocks.refreshBotHostGroups).toHaveBeenCalledWith('local')
  })

  it('offers Rename thread and Delete thread on named threads too', async () => {
    const { container } = renderGroupEntry()
    const namedThread = container.querySelector('[data-bot-sidebar-chat="thread-named"]')
    fireEvent.contextMenu(namedThread!)

    expect(await screen.findByText('Rename thread')).toBeTruthy()
    expect(await screen.findByText('Delete thread')).toBeTruthy()
  })
})
