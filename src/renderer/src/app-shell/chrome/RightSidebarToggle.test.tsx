// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { BotRow } from '@/components/bots/BotRow'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBotNeedsYou, publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { RightSidebarToggle } from './RightSidebarToggle'

afterEach(() => {
  cleanup()
  setBotHostListing({ hosts: [], updateNeeded: [] })
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

it('keeps the right rail closed and badges only the numbered item needing the owner', () => {
  vi.stubGlobal('api', { runtime: { call: () => new Promise(() => {}) } })
  const bot = makeTestBot({ chatSessionId: 'greeting-chat' })
  const home = makeFolderWorkspace({ id: bot.folderWorkspaceId })
  const workspaceId = folderWorkspaceKey(home.id)
  const paneKey = chatPaneKey('greeting-chat')
  const now = Date.now()
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
  publishBots([bot], { threadReplies: false, webhooks: undefined, needsYou: {}, needsYouAt: now })
  useAppStore.setState({
    activeWorktreeId: workspaceId,
    folderWorkspaces: [home],
    rightSidebarOpen: false
  })

  const { container } = render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <RightSidebarToggle />
        <BotRow bot={bot} home={home} isActive onOpen={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  const needsYouBadge = () => container.querySelector('[data-bot-chat-group-activity="needs-you"]')
  act(() => {
    const status = useAppStore.getState()
    status.setAgentStatus(
      paneKey,
      { state: 'working', agentType: 'claude', prompt: 'hi' },
      'Chat',
      undefined,
      {
        worktreeId: workspaceId
      }
    )
    status.setAgentStatus(
      paneKey,
      {
        state: 'done',
        prompt: 'hi',
        agentType: 'claude',
        lastAssistantMessage: 'Hi! How can I help you today?'
      },
      'Chat',
      undefined,
      { worktreeId: workspaceId }
    )
  })
  expect(screen.getByRole('button', { name: 'Toggle right sidebar' })).toBeTruthy()
  expect(needsYouBadge()).toBeNull()
  expect(useAppStore.getState().rightSidebarOpen).toBe(false)

  act(() => publishBotNeedsYou('local', { counts: { [bot.id]: 1 }, at: now + 1 }))
  expect(screen.getByRole('button', { name: 'Show panel · 1 needs you' })).toBeTruthy()
  expect(needsYouBadge()?.textContent).toBe('1')
  expect(useAppStore.getState().rightSidebarOpen).toBe(false)

  act(() => publishBotNeedsYou('local', { counts: {}, at: now + 2 }))
  expect(screen.getByRole('button', { name: 'Toggle right sidebar' })).toBeTruthy()
  expect(needsYouBadge()).toBeNull()
  expect(useAppStore.getState().rightSidebarOpen).toBe(false)
})
