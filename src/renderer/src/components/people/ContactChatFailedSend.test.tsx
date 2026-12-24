// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { OutgoingFailedLine } from './ContactChatFailedSend'

afterEach(cleanup)

const failed: MessageView = {
  clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0211'),
  conversationId: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000001'),
  serverId: null,
  serverSeq: null,
  senderKind: 'person',
  senderId: AccountIdSchema.parse('acct_example'),
  body: 'Example',
  createdAt: '2026-12-08T18:01:00.000Z',
  state: 'failed',
  failureReason: 'bot-host-unavailable'
}

it('shows the reason without hovering and keeps retry, edit and discard available', () => {
  const onRetry = vi.fn()
  const onEdit = vi.fn()
  const onDiscard = vi.fn()
  render(
    <OutgoingFailedLine message={failed} onRetry={onRetry} onEdit={onEdit} onDiscard={onDiscard} />
  )
  expect(screen.getByText(/check the computer that hosts it/)).toBeTruthy()
  for (const name of ['Retry', 'Edit', 'Discard']) {
    fireEvent.click(screen.getByRole('button', { name }))
  }
  expect(onRetry).toHaveBeenCalledWith(failed.clientId)
  expect(onEdit).toHaveBeenCalledWith(failed)
  expect(onDiscard).toHaveBeenCalledWith(failed.clientId)
})

it('distinguishes direct and group membership refusals', () => {
  const message: MessageView = { ...failed, failureReason: 'bot-not-in-group' }
  const props = { message, onRetry: vi.fn(), onDiscard: vi.fn() }
  const { rerender } = render(<OutgoingFailedLine {...props} />)
  expect(screen.getByText(/Choose a bot from the mention list/)).toBeTruthy()
  rerender(<OutgoingFailedLine {...props} isGroup />)
  expect(screen.getByText(/that bot is not in this group/)).toBeTruthy()
})

const SCOUT = BotIdSchema.parse('bot_scout')
const RELAY = BotIdSchema.parse('bot_relay')
const mentioning: MessageView = {
  ...failed,
  body: '@Scout @Relay check the build',
  mentions: [
    { kind: 'bot', botId: SCOUT, label: 'Scout' },
    { kind: 'bot', botId: RELAY, label: 'Relay' }
  ]
}

it('names each refused bot with its own reason and sends without only those', () => {
  const onRetry = vi.fn()
  const { rerender } = render(
    <OutgoingFailedLine
      message={{
        ...mentioning,
        failureReason: 'bot-mention-owner-only',
        failedBots: [{ botId: RELAY, name: 'Server name', reason: 'bot-mention-owner-only' }]
      }}
      isGroup
      onRetry={onRetry}
      onDiscard={vi.fn()}
    />
  )
  expect(screen.getByText(/Only its owner can mention Relay/).textContent).toBe(
    'Not sent · Only its owner can mention Relay. Ask them to share it.'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Send without @Relay' }))
  expect(onRetry).toHaveBeenCalledExactlyOnceWith(mentioning.clientId, [RELAY])

  rerender(
    <OutgoingFailedLine
      message={{
        ...mentioning,
        failureReason: 'bot-not-in-group',
        failedBots: [
          { botId: SCOUT, name: null, reason: 'bot-not-in-group' },
          { botId: RELAY, name: null, reason: 'bot-unavailable' }
        ]
      }}
      isGroup
      onRetry={onRetry}
      onDiscard={vi.fn()}
    />
  )
  expect(screen.getByText(/Scout is not in this group. Relay is unavailable./)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Send without @Scout, @Relay' })).toBeTruthy()
})

it('names the only mentioned bot for an older server, and does not guess between two', () => {
  const props = { onRetry: vi.fn(), onDiscard: vi.fn() }
  const { rerender } = render(
    <OutgoingFailedLine
      {...props}
      message={{ ...mentioning, mentions: mentioning.mentions?.slice(0, 1) }}
    />
  )
  expect(screen.getByText(/Scout is unavailable. Ask its owner/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Send without @Scout' })).toBeTruthy()

  rerender(<OutgoingFailedLine {...props} message={mentioning} />)
  expect(screen.getByText(/This bot is unavailable/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Send without/ })).toBeNull()

  // Nothing would be left to send.
  rerender(
    <OutgoingFailedLine
      {...props}
      message={{ ...mentioning, body: '@Scout', mentions: mentioning.mentions?.slice(0, 1) }}
    />
  )
  expect(screen.queryByRole('button', { name: /Send without/ })).toBeNull()
})
