// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { CHIEF_OF_STAFF_SIDEBAR_DESCRIPTION } from '../../../../shared/bots/chief-of-staff-template'
import { NativeChatEmptyState } from '../native-chat/host-access/NativeChatEmptyState'
import { useBotChatPersona } from './bot-chat-persona'

const state = vi.hoisted((): { bot: Bot | null; description: string | null } => ({
  bot: null,
  description: null
}))

vi.mock('./bot-workspace', () => ({
  useBotForWorkspace: () => state.bot
}))

vi.mock('./bot-soul-description', () => ({
  useBotSoulDescription: () => state.description
}))

vi.mock('../settings/bots/use-bot-home-file', () => ({
  useBotHome: () => null
}))

const baseBot: Bot = {
  id: 'bot-1',
  name: 'Ada',
  hostId: 'local',
  folder: 'ada',
  folderWorkspaceId: 'fw-ada',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}

function Harness(): React.JSX.Element {
  const persona = useBotChatPersona('folder:fw-1')
  return <NativeChatEmptyState kind="empty" agent="claude" persona={persona} />
}

afterEach(() => {
  cleanup()
  state.bot = null
  state.description = null
})

describe('useBotChatPersona', () => {
  it('introduces Tomorrow clearly as the owner’s Personal Chief of Staff in empty chat', () => {
    state.bot = {
      ...baseBot,
      id: 'tomorrow',
      name: 'Tomorrow',
      folder: 'tomorrow',
      folderWorkspaceId: 'fw-tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    state.description = CHIEF_OF_STAFF_SIDEBAR_DESCRIPTION

    const { container } = render(<Harness />)
    expect(screen.getByText('Tomorrow')).not.toBeNull()
    const badge = container.querySelector('[data-slot="native-chat-persona-badge"]')
    expect(badge?.textContent).toBe('Personal Chief of Staff')
    expect(
      screen.getByText(
        'Oversees all your bots, open items, sessions, and connected tools — surfaces what needs your decision and delegates execution to specialist bots.'
      )
    ).not.toBeNull()
  })

  it('keeps the Personal Chief of Staff badge when the owner customizes Tomorrow’s SOUL.md', () => {
    state.bot = {
      ...baseBot,
      id: 'tomorrow',
      name: 'Tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    state.description = 'My custom executive coordinator.'

    const { container } = render(<Harness />)
    expect(container.querySelector('[data-slot="native-chat-persona-badge"]')?.textContent).toBe(
      'Personal Chief of Staff'
    )
    expect(screen.getByText('My custom executive coordinator.')).not.toBeNull()
  })

  it('keeps the standard greeting without a Chief of Staff badge for regular bots', () => {
    state.bot = baseBot
    state.description = 'Answers quick questions.'

    const { container } = render(<Harness />)
    expect(container.querySelector('[data-slot="native-chat-persona-badge"]')).toBeNull()
    expect(screen.getByText('Start a chat with Ada')).not.toBeNull()
    expect(screen.getByText('Answers quick questions.')).not.toBeNull()
  })
})
