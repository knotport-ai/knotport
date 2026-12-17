// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotAgentMenuModel } from '../../../../shared/bots/bot-agent-choices'

const mockState = vi.hoisted(() => ({
  menuModel: {
    state: 'settled',
    rows: [],
    detection: { detectedIds: ['claude'] }
  } as BotAgentMenuModel,
  startSideChat: vi.fn(),
  newHomeChat: vi.fn(async () => {}),
  sharedHost: null as { hostId: string } | null,
  hostOffline: false
}))

vi.mock('@/components/agent/launch-menu/use-new-tab-agent-menu-rows', () => ({
  useNewTabAgentMenuRows: () => mockState.menuModel
}))

vi.mock('@/lib/agent-session/launch/inventory/useAgentDetectionTarget', () => ({
  useAgentDetectionTargetForWorktree: () => undefined
}))

vi.mock('./use-bot-new-chat-launch', () => ({
  useBotNewChatLaunch: () => ({
    startSideChat: mockState.startSideChat,
    newHomeChat: mockState.newHomeChat
  }),
  useBotStartSideChat: () => mockState.startSideChat
}))

vi.mock('@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog', () => ({
  useSharedBotHostOf: () => mockState.sharedHost
}))

vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => mockState.hostOffline
}))

vi.mock('@/lib/agent-session/chat-deletion/knotport-chat-delete', () => ({
  useDeleteKnotportChat: () => vi.fn(async () => {}),
  useKnotportChatDeleteHostReason: () => null
}))

vi.mock('@/lib/agent-session/naming/knotport-chat-rename', () => ({
  useKnotportChatRenameHostReason: () => null
}))

import { BotChatContextMenu } from './BotChatRowMenu'
import { BotRowNewChatMenuItem } from './BotRowNewChatMenuItem'

const BOT: Bot = {
  id: 'kordi',
  name: 'kordi',
  hostId: 'local',
  folder: 'kordi',
  folderWorkspaceId: 'fw-kordi',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-home',
  createdAt: 1,
  updatedAt: 1
}

const HOME_CHAT: BotChatTreeChat = {
  chatId: 'chat-home',
  title: 'Home Chat',
  origin: 'home',
  live: 'idle',
  lastActiveAt: 100,
  unread: false,
  closed: false,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
}

function makeChatRow(agent: 'claude' | 'codex' | 'gemini') {
  return {
    kind: 'chat' as const,
    agent
  }
}

function renderBotRowMenu(props: { shared?: boolean; disabled?: boolean } = {}) {
  return render(
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div>kordi</div>
      </ContextMenuTrigger>
      <ContextMenuContent density="sidebar">
        <BotRowNewChatMenuItem
          bot={BOT}
          workspaceId="folder:fw-kordi"
          shared={props.shared}
          disabled={props.disabled}
        />
      </ContextMenuContent>
    </ContextMenu>
  )
}

beforeEach(() => {
  mockState.menuModel = {
    state: 'settled',
    rows: [makeChatRow('claude')],
    detection: { detectedIds: ['claude'] }
  }
  mockState.startSideChat = vi.fn()
  mockState.newHomeChat = vi.fn(async () => {})
  mockState.sharedHost = null
  mockState.hostOffline = false
})

afterEach(() => {
  cleanup()
})

describe('BotRowNewChatMenuItem', () => {
  it('shows New Home Chat inside the New chat submenu for multi-agent owned bots and invokes newHomeChat', async () => {
    mockState.menuModel = {
      state: 'settled',
      rows: [makeChatRow('claude'), makeChatRow('codex')],
      detection: { detectedIds: ['claude', 'codex'] }
    }
    renderBotRowMenu()

    fireEvent.contextMenu(screen.getByText('kordi'))
    const trigger = screen.getByRole('menuitem', { name: 'New chat' })
    expect(screen.queryByRole('menuitem', { name: /New Home Chat/ })).toBeNull()

    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    const homeItem = await screen.findByRole('menuitem', { name: /New Home Chat/ })
    expect(homeItem.textContent).toContain('starts fresh')

    const submenu = homeItem.closest('[role="menu"]')!
    expect(submenu.querySelector('[role="separator"]')).not.toBeNull()

    fireEvent.click(homeItem)
    expect(mockState.newHomeChat).toHaveBeenCalledTimes(1)
    expect(mockState.startSideChat).not.toHaveBeenCalled()
  })

  it('shows New Home Chat directly beneath New chat for single-agent owned bots and invokes newHomeChat', () => {
    renderBotRowMenu()

    fireEvent.contextMenu(screen.getByText('kordi'))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'New chat',
      'New Home Chatstarts fresh',
      'All chats'
    ])

    fireEvent.click(items[1]!)
    expect(mockState.newHomeChat).toHaveBeenCalledTimes(1)
    expect(mockState.startSideChat).not.toHaveBeenCalled()
  })

  it('omits New Home Chat for shared remote peer bots', () => {
    mockState.menuModel = {
      state: 'settled',
      rows: [makeChatRow('claude'), makeChatRow('codex')],
      detection: { detectedIds: ['claude', 'codex'] }
    }
    renderBotRowMenu({ shared: true })

    fireEvent.contextMenu(screen.getByText('kordi'))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['New chat', 'All chats'])
    expect(screen.queryByRole('menuitem', { name: /New Home Chat/ })).toBeNull()
  })

  it('disables New Home Chat when disabled/offline', () => {
    renderBotRowMenu({ disabled: true })

    fireEvent.contextMenu(screen.getByText('kordi'))
    const homeItem = screen.getByRole('menuitem', { name: /New Home Chat/ })
    expect(homeItem.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(homeItem)
    expect(mockState.newHomeChat).not.toHaveBeenCalled()
  })

  it('disables the New chat submenu trigger when multi-agent bot is disabled/offline', () => {
    mockState.menuModel = {
      state: 'settled',
      rows: [makeChatRow('claude'), makeChatRow('codex')],
      detection: { detectedIds: ['claude', 'codex'] }
    }
    renderBotRowMenu({ disabled: true })

    fireEvent.contextMenu(screen.getByText('kordi'))
    const trigger = screen.getByRole('menuitem', { name: 'New chat' })
    expect(trigger.getAttribute('aria-disabled')).toBe('true')
    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    expect(screen.queryByRole('menuitem', { name: /New Home Chat/ })).toBeNull()
  })
})

describe('BotChatContextMenu Home Chat row', () => {
  it('offers New Home Chat on the live owned Home Chat row and invokes newHomeChat', () => {
    render(
      <BotChatContextMenu bot={BOT} chat={HOME_CHAT} onOpen={() => {}}>
        <div>Home Chat</div>
      </BotChatContextMenu>
    )

    fireEvent.contextMenu(screen.getByText('Home Chat'))
    const homeItem = screen.getByRole('menuitem', { name: /New Home Chat/ })
    expect(homeItem.textContent).toContain('starts fresh')
    fireEvent.click(homeItem)
    expect(mockState.newHomeChat).toHaveBeenCalledTimes(1)
  })

  it('omits New Home Chat for shared bots and disables it when offline', () => {
    mockState.sharedHost = { hostId: 'shared:peer' }
    const { rerender } = render(
      <BotChatContextMenu bot={BOT} chat={HOME_CHAT} onOpen={() => {}}>
        <div>Home Chat</div>
      </BotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Home Chat'))
    expect(screen.queryByRole('menuitem', { name: /New Home Chat/ })).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })

    mockState.sharedHost = null
    mockState.hostOffline = true
    rerender(
      <BotChatContextMenu bot={BOT} chat={HOME_CHAT} onOpen={() => {}}>
        <div>Home Chat</div>
      </BotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Home Chat'))
    const homeItem = screen.getByRole('menuitem', { name: /New Home Chat/ })
    expect(homeItem.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(homeItem)
    expect(mockState.newHomeChat).not.toHaveBeenCalled()
  })
})
