// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  type DirectConversationView,
  type GroupBotMemberView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { DirectChatBotAccess } from './DirectChatBotAccess'

const updateGroupBot = vi.fn()
vi.mock('../people/chat-client-store', () => ({
  getChatClientStore: () => ({ api: { updateGroupBot } })
}))

const owner = AccountIdSchema.parse('acct_owner')
const peer = AccountIdSchema.parse('acct_peer')
const id = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const bot: GroupBotMemberView = {
  kind: 'bot',
  botId: BotIdSchema.parse('bot_plan'),
  displayName: 'Planner',
  ownerAccountId: owner,
  invitedByAccountId: owner,
  avatarDescriptor: {
    source: 'generated',
    seed: 'plan',
    style: 'gaze-3d',
    uploadedAsset: null,
    rendererVersion: null,
    version: 1
  },
  membershipState: 'active',
  accessScope: 'participant_conversations',
  mentionableBy: 'owner',
  speakingMode: 'when_mentioned',
  agentKind: 'claude',
  hostOnline: false,
  joinedAt: '2026-12-08T18:00:00Z',
  leftAt: null
}
const second = {
  ...bot,
  botId: BotIdSchema.parse('bot_research'),
  displayName: 'Research',
  mentionableBy: 'members' as const
}
function section(botMembers: GroupBotMemberView[], agentsAllowed = true) {
  const conversation: DirectConversationView = {
    id,
    peerAccountId: peer,
    peerActive: true,
    botMembers,
    latestSequence: 0,
    deliveredSequence: 0,
    readSequence: 0,
    peerDeliveredSequence: 0,
    peerReadSequence: 0,
    readOutboxSequence: 0,
    unreadCount: 0,
    lastMessage: null,
    updatedAt: bot.joinedAt
  }
  return (
    <DirectChatBotAccess
      conversation={conversation}
      accountId={owner}
      personName="Contact"
      agentsAllowed={agentsAllowed}
    />
  )
}

afterEach(() => {
  cleanup()
  updateGroupBot.mockReset()
})

describe('Direct chat bot access', () => {
  it('shows only active owned members, limits grants and still allows revocation', () => {
    const { rerender } = render(
      section([
        { ...bot, ownerAccountId: peer },
        { ...second, membershipState: 'removed' }
      ])
    )
    expect(screen.queryByRole('region')).toBeNull()
    rerender(section([{ ...bot, accessScope: 'private' }, second]))
    expect(screen.getByRole('switch', { name: /mention Planner/ }).hasAttribute('disabled')).toBe(
      true
    )
    rerender(section([bot, second], false))
    expect(screen.getByRole('switch', { name: /mention Planner/ }).hasAttribute('disabled')).toBe(
      true
    )
    expect(screen.getByRole('switch', { name: /mention Research/ }).hasAttribute('disabled')).toBe(
      false
    )
  })

  it('uses the saved snapshot on error, grant and revocation, without touching another bot', async () => {
    const { rerender } = render(section([bot, second]))
    const control = screen.getByRole('switch', { name: 'Allow Contact to mention Planner' })
    updateGroupBot.mockResolvedValueOnce({ ok: false })
    fireEvent.click(control)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(control.getAttribute('aria-checked')).toBe('false')
    for (const mentionableBy of ['members', 'owner'] as const) {
      updateGroupBot.mockResolvedValueOnce({ ok: true })
      await act(async () => {
        fireEvent.click(control)
      })
      expect(updateGroupBot).toHaveBeenLastCalledWith({
        conversationId: id,
        botId: bot.botId,
        mentionableBy
      })
      rerender(section([{ ...bot, mentionableBy }, second]))
      expect(control.getAttribute('aria-checked')).toBe(String(mentionableBy === 'members'))
      expect(
        screen.getByRole('switch', { name: /mention Research/ }).getAttribute('aria-checked')
      ).toBe('true')
      expect(screen.queryByRole('alert')).toBeNull()
    }
  })
})
