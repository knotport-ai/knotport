// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { botChatFoldKey, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../../shared/bots/bot-sidebar-view'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { BotSidebarEntry } from './BotSidebarEntry'
import { chat, worker } from './bot-sidebar-entry-fixture'

const NOW = 1_700_000_000_000
const LEAF = '11111111-1111-4111-8111-111111111111'
const status = createCompatibleRuntimeStatusResponse()
let instance = 0

const line = (name: string) =>
  makeWorktree({
    id: `repo-1::/${name}`,
    instanceId: `${name}-instance`,
    repoId: 'repo-1',
    path: `/${name}`,
    displayName: name
  })
const parent = line('parent')
const child = line('child')
const lineage = {
  origin: 'orchestration' as const,
  capture: { source: 'orchestration-context' as const, confidence: 'explicit' as const },
  createdAt: 1
}

/** A sleeping parent whose worker ended under the side chat, and its child with an agent in this state,
 *  while the list hides sleeping workers. `ran`: the workspaces a worker was sent to. */
function renderBot(
  side: Partial<BotChatTreeChat>,
  state: AgentStatusEntry['state'],
  ran = [parent]
) {
  const id = `sleeping-parent-${++instance}`
  const bot = makeTestBot({ id, folderWorkspaceId: id, chatSessionId: 'home' })
  const home = makeFolderWorkspace({ id, name: bot.name })
  const chats = [
    chat('home', 'Home Chat', 'home', {}),
    chat(
      'side',
      'Side chat',
      'side',
      { finished: ran.map(({ displayName }) => worker(displayName, 'done')) },
      { lastActiveAt: NOW, tab: true, ...side }
    )
  ]
  Reflect.set(window, 'api', {
    ui: { set: async () => {} },
    runtime: {
      getStatus: async () => status.result,
      call: async ({ method }: { method: string }) => {
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chatTree') {
          const workspaceChats = Object.fromEntries(ran.map(({ id: each }) => [each, 'side']))
          return { ok: true, result: { chats, workspaceChats, workspacesWithoutWorkers: [] } }
        }
        return method === 'bots.chats.group.list'
          ? { ok: true, result: emptyChatTopics() }
          : new Promise(() => {})
      }
    }
  })
  const paneKey = `tab:${LEAF}`
  const agent: AgentStatusEntry = {
    paneKey,
    worktreeId: child.id,
    agentType: 'claude',
    state,
    prompt: 'Read the logs',
    updatedAt: NOW,
    stateStartedAt: NOW,
    stateHistory: []
  }
  useAppStore.setState({
    folderWorkspaces: [home],
    worktreesByRepo: { 'repo-1': [parent, child] },
    workspaceLineageByChildKey: {
      [worktreeWorkspaceKey(parent.id)]: {
        childWorkspaceKey: worktreeWorkspaceKey(parent.id),
        parentWorkspaceKey: folderWorkspaceKey(id),
        ...lineage
      }
    },
    worktreeLineageById: {
      [child.id]: {
        worktreeId: child.id,
        worktreeInstanceId: child.instanceId!,
        parentWorktreeId: parent.id,
        parentWorktreeInstanceId: parent.instanceId!,
        ...lineage
      }
    },
    botSidebarView: { ...DEFAULT_BOT_SIDEBAR_VIEW, hideSleepingWorkers: true },
    botChatFolds: {
      [botChatFoldKey('local', id, 'home')]: 'open',
      [botChatFoldKey('local', id, 'side')]: 'open'
    },
    tabsByWorktree: {
      [child.id]: [makeTab({ id: 'tab', worktreeId: child.id, ptyId: 'pty', title: 'zsh' })]
    },
    ptyIdsByTabId: { tab: ['pty'] },
    terminalLayoutsByTabId: {
      tab: {
        root: { type: 'leaf', leafId: LEAF },
        activeLeafId: LEAF,
        expandedLeafId: null,
        ptyIdsByLeafId: { [LEAF]: 'pty' }
      }
    },
    agentStatusByPaneKey: acceptedAgentStatuses([[paneKey, agent]])
  })
  const { container } = render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <BotSidebarEntry bot={bot} home={home} isActive={false} onOpen={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  const identityOf = (element: Element) => element.getAttribute('data-bot-sidebar-line')
  return {
    landed: () =>
      waitFor(() =>
        expect(container.querySelector('[data-bot-sidebar-chat="home"]')).not.toBeNull()
      ),
    lines: () => [...container.querySelectorAll('[data-bot-sidebar-line]')].map(identityOf)
  }
}

beforeEach(() => {
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, 'api')
})

it('keeps a sleeping parent while an agent in its child waits for approval', async () => {
  const { landed, lines } = renderBot({}, 'waiting')
  await landed()
  expect(lines()).toEqual([parent, child].map(getWorktreeHostIdentity))
})

it('hides a sleeping parent once no agent under it works or waits', async () => {
  const { landed, lines } = renderBot({}, 'done')
  await landed()
  expect(lines()).toEqual([])
})

it('moves a waiting agent to Home when the chat its workspace had is closed', async () => {
  const { landed, lines } = renderBot({ closed: true }, 'waiting', [parent, child])
  await landed()
  expect(lines()).toEqual([child].map(getWorktreeHostIdentity))
})
