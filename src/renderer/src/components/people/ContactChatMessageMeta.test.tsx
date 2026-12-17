// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { OutgoingFailedLine } from './ContactChatMessageMeta'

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
