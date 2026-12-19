// @vitest-environment happy-dom
import { useMemo, useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ContactChatMessageRow } from '@/components/people/ContactChatMessageRow'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from './use-native-chat-context-menu'

afterEach(cleanup)

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const RIYA = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_scout')

function makeMessage(
  overrides: Omit<Partial<MessageView>, 'clientId'> & { clientId: string; body: string }
): MessageView {
  return {
    serverId: null,
    serverSeq: null,
    conversationId: CONV_ID,
    senderId: RIYA,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    createdAt: '2026-12-08T00:00:00Z',
    state: 'delivered',
    failureReason: null,
    ...overrides,
    clientId: ClientMessageIdSchema.parse(overrides.clientId)
  }
}

function ContextMenuHarness({
  messages,
  withPaneHandOff = false,
  children
}: {
  messages: Readonly<Record<string, string>>
  withPaneHandOff?: boolean
  children: React.ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef(null)
  const messageListRef = useMemo(
    () => ({
      current: {
        messageCopyText: (id: string) => messages[id] ?? null
      }
    }),
    [messages]
  )
  const { onContextMenuCapture, onPointerDownCapture, menu } = useNativeChatContextMenu({
    rootRef,
    composerRef,
    showTerminalPaneActions: false,
    onHandOff: withPaneHandOff ? () => {} : undefined,
    enableMessageHandOff: true,
    forwardContext: { sourceLabel: 'Test chat', defaultBotName: 'Scout', defaultPeerName: 'Riya' },
    messageListRef,
    actions: { ...emptyNativeChatContextMenuActions, onPaste: () => {} }
  })
  return (
    <div
      ref={rootRef}
      onContextMenuCapture={onContextMenuCapture}
      onPointerDownCapture={onPointerDownCapture}
    >
      {children}
      {menu}
    </div>
  )
}

describe('Universal Hand off to agent & Forward to… message context menus', () => {
  it('leaves the workspace picker to its trigger and keeps the chat menu elsewhere', async () => {
    const pick = vi.fn()
    render(
      <TooltipProvider>
        <ContextMenuHarness withPaneHandOff messages={{}}>
          <button type="button" data-conversation-target-menu="" onContextMenu={pick}>
            <span>Choose workspace</span>
          </button>
          <button type="button">Single workspace</button>
        </ContextMenuHarness>
      </TooltipProvider>
    )
    fireEvent.contextMenu(screen.getByText('Choose workspace'))
    expect(pick).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.contextMenu(screen.getByText('Single workspace'))
    expect(await screen.findByText('Hand off to agent')).toBeTruthy()
  })

  it('shows both Hand off to agent and Forward to… on Bot chat user and Bot messages', async () => {
    render(
      <TooltipProvider>
        <ContextMenuHarness
          withPaneHandOff
          messages={{
            'u-1': 'Check the failing migration',
            'b-1': 'Found a missing index in bot_groups'
          }}
        >
          <div data-native-chat-message-id="u-1" data-native-chat-message-author="user">
            Check the failing migration
          </div>
          <div data-native-chat-message-id="b-1" data-native-chat-message-author="agent">
            Found a missing index in bot_groups
          </div>
        </ContextMenuHarness>
      </TooltipProvider>
    )

    fireEvent.contextMenu(screen.getByText('Check the failing migration'))
    expect(await screen.findByText('Hand off to agent')).toBeTruthy()
    expect(await screen.findByText('Forward to…')).toBeTruthy()

    fireEvent.contextMenu(screen.getByText('Found a missing index in bot_groups'))
    expect(await screen.findByText('Hand off to agent')).toBeTruthy()
    expect(await screen.findByText('Forward to…')).toBeTruthy()
  })

  it('shows both Hand off to agent and Forward to… on 1:1 People DM incoming and outgoing messages', async () => {
    const incoming = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000001',
      senderId: RIYA,
      body: 'Hey, can you check PR #42?'
    })
    const outgoing = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000002',
      senderId: ME,
      body: 'On it right now!'
    })

    render(
      <TooltipProvider>
        <ContextMenuHarness
          messages={{
            [incoming.clientId]: incoming.body,
            [outgoing.clientId]: outgoing.body
          }}
        >
          <ContactChatMessageRow
            message={incoming}
            isOwn={false}
            showHeader
            person={{ name: 'Riya Patel', face: { kind: 'generated', seed: 'riya' } }}
            onRetry={() => {}}
            onDiscard={() => {}}
          />
          <ContactChatMessageRow
            message={outgoing}
            isOwn
            showHeader
            person={{ name: 'Riya Patel', face: { kind: 'generated', seed: 'riya' } }}
            onRetry={() => {}}
            onDiscard={() => {}}
          />
        </ContextMenuHarness>
      </TooltipProvider>
    )

    fireEvent.contextMenu(screen.getByText('Hey, can you check PR #42?'))
    expect(await screen.findByText('Hand off to agent')).toBeTruthy()
    expect(await screen.findByText('Forward to…')).toBeTruthy()

    fireEvent.contextMenu(screen.getByText('On it right now!'))
    expect(await screen.findByText('Hand off to agent')).toBeTruthy()
    expect(await screen.findByText('Forward to…')).toBeTruthy()
  })

  it('shows both Hand off to agent and Forward to… on UnifiedGroupChat person and Bot messages', async () => {
    const group: GroupConversationView = {
      id: CONV_ID,
      kind: 'group',
      title: 'Release planning',
      groupAvatarAsset: null,
      origin: 'native',
      syncState: 'synced',
      folderWorkspaceId: null,
      speakingMode: 'when_mentioned',
      closedAt: null,
      closedByAccountId: null,
      members: [
        {
          kind: 'person',
          accountId: ME,
          displayName: 'Shu',
          avatarUrl: null,
          role: 'owner',
          membershipState: 'active',
          lastDeliveredSequence: 1,
          lastReadSequence: 1,
          joinedAt: '2026-12-08T00:00:00Z',
          leftAt: null
        },
        {
          kind: 'person',
          accountId: RIYA,
          displayName: 'Riya Patel',
          avatarUrl: null,
          role: 'member',
          membershipState: 'active',
          lastDeliveredSequence: 1,
          lastReadSequence: 1,
          joinedAt: '2026-12-08T00:00:00Z',
          leftAt: null
        }
      ],
      botMembers: [
        {
          kind: 'bot',
          botId: BOT_ID,
          ownerAccountId: ME,
          invitedByAccountId: ME,
          displayName: 'Release Scout',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 's1',
            rendererVersion: null,
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'members',
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T00:00:00Z',
          leftAt: null
        }
      ],
      latestSequence: 2,
      deliveredSequence: 2,
      readSequence: 2,
      unreadCount: 0,
      needsYouCount: 0,
      lastMessage: null,
      sidebarOrder: 0,
      updatedAt: '2026-12-08T00:00:00Z'
    }

    const personMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000010',
      senderId: RIYA,
      senderKind: 'person',
      body: 'Ready for RC1 cut?'
    })
    const botMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000011',
      senderId: ME,
      senderKind: 'bot',
      senderBotId: BOT_ID,
      kind: 'bot_reply',
      body: 'All smoke checks are green.'
    })
    const forwardedMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000012',
      senderId: ME,
      senderKind: 'person',
      body: 'Forwarded from Release Scout (Release planning):\n### Smoke\n- **Status:** `passed`'
    })

    render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[personMsg, botMsg, forwardedMsg]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    fireEvent.contextMenu(screen.getByText('Ready for RC1 cut?'))
    expect(await screen.findByText('Hand off to Agent…')).toBeTruthy()
    expect(await screen.findByText('Forward…')).toBeTruthy()
    expect(screen.getByText('Quote')).toBeTruthy()
    expect(screen.getByText('Open discussion')).toBeTruthy()
    expect(screen.getByText('Pin')).toBeTruthy()
    expect(screen.getByText('Select messages')).toBeTruthy()
    expect(screen.getByText('Delete')).toBeTruthy()

    fireEvent.contextMenu(screen.getByText('All smoke checks are green.'))
    expect(await screen.findByText('Hand off to Agent…')).toBeTruthy()
    expect(await screen.findByText('Forward…')).toBeTruthy()

    fireEvent.contextMenu(screen.getByText('passed'))
    expect(await screen.findByText('Hand off to Agent…')).toBeTruthy()
    expect(await screen.findByText('Forward…')).toBeTruthy()
  })
})
