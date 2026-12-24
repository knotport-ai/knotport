// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type DirectConversationView,
  type GroupBotMemberView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { ContactChatTranscriptMessages } from './ContactChatTranscriptMessages'
import { buildDirectMentionCandidates } from './direct-chat-bot-mention-resolve'
import { DirectChatBotMentionPopover } from './DirectChatBotMentionBar'
import type { ContactView } from './people-view-model'

const ME = AccountIdSchema.parse('acct_me')
const PEER = AccountIdSchema.parse('acct_peer')

const PERSON: ContactView = {
  id: PEER,
  name: 'Sam York',
  handle: '@samyork',
  face: { kind: 'generated', seed: 'samyork' },
  presence: { kind: 'online' },
  agentsAllowed: true
}
const DELEGATIONS: ConversationDelegationsState = {
  delegations: [],
  byOriginMessageId: new Map(),
  byId: new Map(),
  busyId: null,
  actions: {
    onAccept: async () => {},
    onAskBack: async () => {},
    onAnswer: async () => {},
    onComplete: async () => {},
    onDecline: async () => {},
    onWithdraw: async () => {}
  },
  createDelegation: async () => null,
  refresh: async () => {}
}

afterEach(cleanup)

function member(id: string, displayName: string, hostOnline: boolean): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: BotIdSchema.parse(id),
    ownerAccountId: PEER,
    invitedByAccountId: PEER,
    displayName,
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: id,
      rendererVersion: 'gaze-3d-v1',
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'claude',
    accessScope: 'participant_conversations',
    mentionableBy: 'members',
    speakingMode: 'conversation',
    membershipState: 'active',
    hostOnline,
    joinedAt: '2026-12-08T00:00:00Z',
    leftAt: null
  }
}

const CONVERSATION: DirectConversationView = {
  id: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000001'),
  peerAccountId: PEER,
  peerActive: true,
  botMembers: [member('bot_scout', 'Scout', true), member('bot_relay', 'Relay', false)],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  peerDeliveredSequence: 0,
  peerReadSequence: 0,
  readOutboxSequence: 0,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:05:00Z'
}

it('marks an offline bot in the direct chat picker and still lets it be picked', () => {
  const onSelect = vi.fn()
  const { container } = render(
    <DirectChatBotMentionPopover
      candidates={buildDirectMentionCandidates({
        query: '',
        ownBots: [],
        invitedBotIds: new Set(),
        conversation: CONVERSATION,
        accountId: ME,
        personName: 'Sam York'
      })}
      selectedIndex={0}
      onHoverIndex={vi.fn()}
      onSelect={onSelect}
    />
  )
  const option = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-direct-bot-option="${id}"]`)!
  expect(option('bot_scout').textContent).not.toContain('Last seen offline')
  expect(option('bot_relay').textContent).toContain('Last seen offline')
  expect(option('bot_relay').disabled).toBe(false)
  fireEvent.click(option('bot_relay'))
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ botId: 'bot_relay', offline: true })
  )
})

it('shows under one sent message that an online bot works and which bot is offline', () => {
  const serverId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0401')
  const message: MessageView = {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0411'),
    serverId,
    conversationId: CONVERSATION.id,
    serverSeq: 1,
    senderId: ME,
    senderKind: 'person',
    kind: 'text',
    body: '@Scout @Relay hi',
    createdAt: '2026-12-08T18:01:00.000Z',
    state: 'sent',
    failureReason: null
  }
  const run = { conversationId: CONVERSATION.id, stepLabel: null, triggerMessageId: serverId }
  const { container } = render(
    <TooltipProvider>
      <ContactChatTranscriptMessages
        messages={[message]}
        activeRuns={[
          {
            ...run,
            runId: 'run-online',
            botId: BotIdSchema.parse('bot_scout'),
            ownerAccountId: PEER,
            state: 'working',
            startedAt: 1_000
          },
          {
            ...run,
            runId: 'run-offline',
            botId: BotIdSchema.parse('bot_relay'),
            ownerAccountId: PEER,
            state: 'offline',
            startedAt: null
          }
        ]}
        conversation={CONVERSATION}
        ownBots={[]}
        accountId={ME}
        person={PERSON}
        delegations={DELEGATIONS}
        mentionHints={[]}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onReply={vi.fn()}
      />
    </TooltipProvider>
  )
  const anchored = container.querySelector(`[data-anchored-agent-runs="${serverId}"]`)
  expect(anchored?.textContent).toContain('Scout')
  const offline = anchored?.querySelectorAll('[data-agent-run-offline]')
  expect(offline).toHaveLength(1)
  expect(offline?.[0]?.textContent).toContain(
    'Relay is offline. Ask Sam York to open Knotport on the computer that hosts it.'
  )
  expect(offline?.[0]?.textContent).not.toMatch(/reply|later|when/i)
  expect(container.querySelector('[data-message-retry]')).toBeNull()
})
