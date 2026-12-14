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
  it('uses the Superagent name once in empty Home Chat', () => {
    state.bot = {
      ...baseBot,
      id: 'tomorrow',
      name: 'Superagent',
      folder: 'tomorrow',
      folderWorkspaceId: 'fw-tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    state.description = CHIEF_OF_STAFF_SIDEBAR_DESCRIPTION

    const { container } = render(<Harness />)
    expect(screen.getAllByText('Superagent')).toHaveLength(1)
    const badge = container.querySelector('[data-slot="native-chat-persona-badge"]')
    expect(badge).toBeNull()
    expect(
      screen.getByText(
        'Shows what needs your decision and delegates work across your bots, chats, and connected tools.'
      )
    ).not.toBeNull()
  })

  it('keeps the owner’s custom Superagent description', () => {
    state.bot = {
      ...baseBot,
      id: 'tomorrow',
      name: 'Superagent',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    state.description = 'My custom executive coordinator.'

    const { container } = render(<Harness />)
    expect(container.querySelector('[data-slot="native-chat-persona-badge"]')).toBeNull()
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
