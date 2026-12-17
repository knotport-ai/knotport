// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type * as ChatStore from '../people/chat-client-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ChatSnapshot,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  extractMentionQuery,
  buildGroupMentionHints,
  buildUnifiedGroupMentionCandidates,
  resolveGroupMentionsForSend
} from './unified-group-mentions'
import { UnifiedGroupChatView } from './UnifiedGroupChat'

const invite = vi.fn()
const refresh = vi.fn(async () => true)
let snapshot: ChatSnapshot = { status: 'off' }
vi.mock('../people/chat-client-store', async (original) => {
  const actual = await original<typeof ChatStore>()
  return {
    ...actual,
    getChatClientStore: () => ({
      ...actual.getChatClientStore(),
      api: { inviteGroupBot: invite },
      getSnapshot: () => snapshot,
      refreshBotDirectory: refresh
    })
  }
})

afterEach(() => {
  cleanup()
  snapshot = { status: 'off' }
  invite.mockReset()
  refresh.mockClear()
})

const LOCAL_BOT: Bot = {
  id: 'bot_uninvited_local',
  name: 'Planner',
  hostId: 'local',
  folder: 'secret',
  folderWorkspaceId: 'fw-secret',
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

const SHU = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const LIN = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_OPEN = BotIdSchema.parse('bot_remember')
const BOT_OWNER_ONLY = BotIdSchema.parse('bot_owner_only')
const BOT_MUTED = BotIdSchema.parse('bot_muted')
const BOT_LEFT = BotIdSchema.parse('bot_left')

const GROUP: GroupConversationView = {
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
      accountId: SHU,
      displayName: 'Shu',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: LIN,
      displayName: 'Lin',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_OPEN,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Remember anything',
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
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_OWNER_ONLY,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Private notes',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's2',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'owner',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_MUTED,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Quiet watcher',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's3',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'muted',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_LEFT,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Removed bot',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's4',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'left',
      hostOnline: true,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: '2026-12-07T01:00:00Z'
    }
  ],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: '2026-12-07T00:00:00Z'
}

describe('group mention picker and live working status', () => {
  it('lists people first, then only active invited bots, dimming muted and owner-only bots for non-owners', () => {
    const candidates = buildUnifiedGroupMentionCandidates(GROUP, LIN, '')
    expect(candidates.map((c) => c.name)).toEqual([
      'Shu',
      'Remember anything',
      'Private notes',
      'Quiet watcher',
      'everyone'
    ])
    // Left / uninvited bot is strictly excluded.
    expect(candidates.some((c) => c.name === 'Removed bot')).toBe(false)

    const ownerOnly = candidates.find((c) => c.name === 'Private notes')
    expect(ownerOnly?.kind).toBe('bot')
    if (ownerOnly?.kind === 'bot') {
      expect(ownerOnly.dimmed).toBe(true)
      expect(ownerOnly.disabled).toBe(true)
      expect(ownerOnly.dimmedReason).toBe('owner-only')
    }

    const muted = candidates.find((c) => c.name === 'Quiet watcher')
    expect(muted?.kind).toBe('bot')
    if (muted?.kind === 'bot') {
      expect(muted.dimmed).toBe(true)
      expect(muted.disabled).toBe(false)
      expect(muted.dimmedReason).toBe('muted')
    }
  })

  it('renders live Working for Ns · <step_label>, offline notice, strict @ picker, and hides deprecated bot_invite_request notices', () => {
    const onManageMembers = vi.fn()
    const requestMessage: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440999'),
      serverId: null,
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: LIN,
      senderKind: 'system',
      senderBotId: null,
      kind: 'bot_invite_request',
      body: 'Asked to bring a bot',
      metadata: {
        event: 'bot_invite_requested',
        actor_account_id: LIN,
        target_account_id: SHU
      },
      createdAt: '2026-12-07T00:05:00Z',
      state: 'read',
      failureReason: null
    }
    const legacyRequestNotice: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440998'),
      serverId: null,
      conversationId: CONV_ID,
      serverSeq: 3,
      senderId: LIN,
      senderKind: 'system',
      senderBotId: null,
      kind: 'event',
      body: '',
      metadata: {
        event: 'bot_invite_requested',
        actor_account_id: LIN,
        target_account_id: SHU
      },
      createdAt: '2026-12-07T00:06:00Z',
      state: 'read',
      failureReason: null
    }

    const { container, getByTestId, getByText, queryByText } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={SHU}
          messages={[requestMessage, legacyRequestNotice]}
          localBots={[LOCAL_BOT]}
          activeRuns={[
            {
              runId: 'run-1',
              botId: BOT_OPEN,
              ownerAccountId: SHU,
              state: 'working',
              startedAt: Date.now() - 8000,
              stepLabel: 'Searching web'
            },
            {
              runId: 'run-2',
              botId: BOT_MUTED,
              ownerAccountId: SHU,
              state: 'offline',
              startedAt: null,
              stepLabel: null
            }
          ]}
          initialDraft="@"
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={onManageMembers}
        />
      </TooltipProvider>
    )

    // Local presence alone cannot authorize an invitation.
    const picker = getByTestId('unified-group-mention-picker')
    expect(picker.textContent).toContain('Lin')
    expect(picker.textContent).toContain('Remember anything')
    expect(picker.textContent).not.toContain('Planner')

    const input = container.querySelector<HTMLTextAreaElement>(
      '[data-group-composer-column] textarea'
    )!
    const menu = () => screen.queryByTestId('unified-group-mention-picker')
    fireEvent.compositionStart(input)
    expect(menu()).toBeNull()
    fireEvent.compositionEnd(input)
    const member = Array.from(menu()!.querySelectorAll('button')).find((node) =>
      node.textContent?.includes('Remember anything')
    )!
    fireEvent.click(member)
    expect(menu()).toBeNull()
    expect(input.value).toBe('@Remember anything ')
    const type = (value: string) =>
      fireEvent.change(input, { target: { value, selectionStart: value.length } })
    type('@Remember anything hi')
    expect(menu()).toBeNull()
    type('@Remember anything hi @')
    expect(menu()).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(menu()).toBeNull()

    // Live step label & offline notice rendered (owned by viewer -> "your Knotport").
    expect(getByText('Searching web')).toBeTruthy()
    expect(
      getByText('Quiet watcher is offline — it will answer when your Knotport is back.')
    ).toBeTruthy()

    // Deprecated "Asked to bring a bot" / "Bring a bot" / "Not now" UI is completely removed.
    expect(queryByText('Asked to bring a bot')).toBeNull()
    expect(queryByText('Lin asked you to bring a bot')).toBeNull()
    expect(queryByText('Bring a bot')).toBeNull()
    expect(queryByText('Not now')).toBeNull()
    expect(container.querySelector('[data-bot-invite-request-actions]')).toBeNull()
    expect(container.querySelector('[data-group-event-line]')).toBeNull()
  })

  it('omits redundant group title/avatar from header, keeps Manage members, and aligns Working->Reply atomically at 13px', () => {
    const onManageMembers = vi.fn()
    const triggerServerId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9001')
    const userMessage: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440910'),
      serverId: triggerServerId,
      conversationId: CONV_ID,
      serverSeq: 1,
      senderId: SHU,
      senderKind: 'person',
      senderBotId: null,
      kind: 'text',
      body: '@Remember anything hi',
      createdAt: '2026-12-07T00:05:00Z',
      state: 'read',
      failureReason: null
    }
    const botReply: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440911'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9002'),
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: SHU,
      senderKind: 'bot',
      senderBotId: BOT_OPEN,
      kind: 'bot_reply',
      body: 'Hi Shu! Ready to help.',
      metadata: { answers_message_id: triggerServerId },
      createdAt: '2026-12-07T00:05:05Z',
      state: 'read',
      failureReason: null
    }
    const run = {
      runId: 'run-atomic-1',
      botId: BOT_OPEN,
      ownerAccountId: SHU,
      state: 'working' as const,
      startedAt: Date.now() - 4000,
      stepLabel: 'Working',
      triggerMessageId: triggerServerId
    }

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={SHU}
          messages={[userMessage]}
          localBots={[]}
          activeRuns={[run]}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={onManageMembers}
        />
      </TooltipProvider>
    )

    // Borderless floating top-right header: no full-width border-b bar, keeps member count, New thread, Manage members & Chat settings.
    const header = container.querySelector<HTMLElement>('[data-unified-group-header]')
    expect(header).not.toBeNull()
    expect(header?.className).toContain('absolute')
    expect(header?.className).toContain('pointer-events-none')
    expect(header?.className).not.toContain('border-b')
    expect(header?.className).not.toContain('h-9')
    const floatingCluster = header?.querySelector<HTMLElement>('[data-floating-chat-actions]')
    expect(floatingCluster?.className).toContain('pointer-events-auto')
    expect(header?.textContent).not.toContain('Release planning')
    expect(header?.querySelector('[data-testid="bot-group-mosaic"]')).toBeNull()
    expect(header?.textContent).toContain('2 people · 3 bots')
    expect(header?.querySelector('button[aria-label="New thread"]')).not.toBeNull()
    const manageBtn = header?.querySelector<HTMLButtonElement>(
      'button[aria-label="Manage members"]'
    )
    expect(manageBtn).not.toBeNull()
    fireEvent.click(manageBtn!)
    expect(onManageMembers).toHaveBeenCalledTimes(1)

    // Working row uses identical row & avatar slot geometry as final Bot reply.
    const workingRow = container.querySelector<HTMLElement>(
      `[data-agent-run-progress="${BOT_OPEN}"]`
    )
    expect(workingRow).not.toBeNull()
    expect(workingRow?.className).toContain('flex items-start gap-2.5')
    expect((workingRow?.firstElementChild as HTMLElement | null)?.className).toContain(
      'w-6 shrink-0 pt-0.5'
    )
    expect(workingRow?.textContent).toContain('Remember anything')
    expect(workingRow?.textContent).toContain('Owner · You')
    expect(workingRow?.textContent).not.toContain('’s bot')

    // Race A: bot_invited notice arrives & activeRuns clears BEFORE reply lands -> Working row stays mounted (no collapse gap).
    const inviteNotice: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440912'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9003'),
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: SHU,
      senderKind: 'system',
      senderBotId: BOT_OPEN,
      kind: 'event',
      body: 'Invited bot Remember anything',
      metadata: {
        event: 'bot_invited',
        bot_id: BOT_OPEN,
        display_name: 'Remember anything',
        actor_account_id: SHU
      },
      createdAt: '2026-12-07T00:05:01Z',
      state: 'read',
      failureReason: null
    }
    const endedCompleted = [
      {
        runId: run.runId,
        botId: BOT_OPEN,
        outcome: 'completed' as const,
        replyMessageId: botReply.serverId,
        triggerMessageId: triggerServerId
      }
    ]
    rerender(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={SHU}
          messages={[userMessage, inviteNotice]}
          localBots={[]}
          activeRuns={[]}
          endedRuns={endedCompleted}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={onManageMembers}
        />
      </TooltipProvider>
    )
    expect(container.querySelector(`[data-agent-run-progress="${BOT_OPEN}"]`)).not.toBeNull()

    // Race B: reply arrives while activeRuns still has the run -> Working hides immediately (no duplicate).
    rerender(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={SHU}
          messages={[userMessage, inviteNotice, botReply]}
          localBots={[]}
          activeRuns={[run]}
          endedRuns={endedCompleted}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={onManageMembers}
        />
      </TooltipProvider>
    )
    expect(container.querySelector(`[data-agent-run-progress="${BOT_OPEN}"]`)).toBeNull()
    const replyRow = container.querySelector<HTMLElement>(
      '[data-native-chat-message-author="agent"]'
    )
    expect(replyRow).not.toBeNull()
    expect(replyRow?.className).toContain('flex items-start gap-2.5')
    expect((replyRow?.firstElementChild as HTMLElement | null)?.className).toContain(
      'w-6 shrink-0 pt-0.5'
    )

    // Scalable chat typography across bot reply and composer (13px at default).
    expect(replyRow?.querySelector<HTMLElement>('[data-bot-markdown-body]')?.className).toContain(
      'text-sm'
    )
    expect(replyRow?.textContent).toContain('Owner · You')
    expect(container.querySelector<HTMLTextAreaElement>('textarea')?.className).toContain('text-sm')
  })

  it('unifies Owner · <Name> badge for peer bots and anchors offline notices under their triggering message with "your Knotport" grammar', () => {
    const trigger1Id = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9101')
    const trigger2Id = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9102')
    const reply2Id = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9103')
    const msg1: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655449101'),
      serverId: trigger1Id,
      conversationId: CONV_ID,
      serverSeq: 1,
      senderId: LIN,
      senderKind: 'person',
      senderBotId: null,
      kind: 'text',
      body: '@Remember anything hi',
      createdAt: '2026-12-07T00:05:00Z',
      state: 'read',
      failureReason: null
    }
    const msg2: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655449102'),
      serverId: trigger2Id,
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: SHU,
      senderKind: 'person',
      senderBotId: null,
      kind: 'text',
      body: '@Ask me anything hi',
      createdAt: '2026-12-07T00:05:05Z',
      state: 'read',
      failureReason: null
    }
    const peerBotReply: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655449103'),
      serverId: reply2Id,
      conversationId: CONV_ID,
      serverSeq: 3,
      senderId: LIN,
      senderKind: 'bot',
      senderBotId: BOT_OWNER_ONLY,
      kind: 'bot_reply',
      body: 'Hi from Private notes!',
      createdAt: '2026-12-07T00:05:10Z',
      state: 'read',
      failureReason: null
    }

    const groupWithPeerBot: GroupConversationView = {
      ...GROUP,
      botMembers: [
        ...GROUP.botMembers.filter((b) => b.botId !== BOT_OWNER_ONLY),
        {
          ...GROUP.botMembers.find((b) => b.botId === BOT_OWNER_ONLY)!,
          ownerAccountId: LIN,
          invitedByAccountId: LIN
        }
      ]
    }

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={groupWithPeerBot}
          accountId={SHU}
          messages={[msg1, msg2, peerBotReply]}
          localBots={[]}
          activeRuns={[
            {
              runId: 'run-offline-own',
              botId: BOT_OPEN,
              ownerAccountId: SHU,
              state: 'offline',
              startedAt: null,
              stepLabel: null,
              triggerMessageId: trigger1Id
            }
          ]}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={vi.fn()}
        />
      </TooltipProvider>
    )

    // Peer's bot uses unified "Owner · Lin" pill format (never "Lin’s bot").
    const botRow = container.querySelector<HTMLElement>('[data-native-chat-message-author="agent"]')
    expect(botRow?.textContent).toContain('Owner · Lin')
    expect(botRow?.textContent).not.toContain('Lin’s bot')

    // Offline notice is anchored right after msg1 (BEFORE msg2 & peerBotReply), NOT slid to bottom.
    const anchored = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${trigger1Id}"]`
    )
    expect(anchored).not.toBeNull()
    expect(anchored?.textContent).toContain(
      'Remember anything is offline — it will answer when your Knotport is back.'
    )
    expect(anchored?.textContent).not.toContain('You’s')
    expect(container.querySelector('[data-unified-group-active-runs]')).toBeNull()

    const msg1El = container.querySelector<HTMLElement>(`[data-contact-message="${msg1.clientId}"]`)
    const msg2El = container.querySelector<HTMLElement>(`[data-contact-message="${msg2.clientId}"]`)
    expect(msg1El && anchored && msg2El).toBeTruthy()
    expect(
      Boolean(msg1El!.compareDocumentPosition(anchored!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(
      Boolean(anchored!.compareDocumentPosition(msg2El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
  })

  it('mounts the visible Chat settings appearance menu in UnifiedGroupChat, updates Width and Text size, and keeps hover actions out of flow', async () => {
    const previousSettings = useAppStore.getState().settings
    const previousUpdateSettings = useAppStore.getState().updateSettings
    try {
      act(() => {
        useAppStore.setState({
          settings: {
            ...previousSettings,
            nativeChatAppearance: undefined
          } as typeof previousSettings,
          updateSettings: async (updates) => {
            useAppStore.setState((state) => ({
              settings: state.settings ? { ...state.settings, ...updates } : state.settings
            }))
          }
        })
      })

      const botReply: MessageView = {
        clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655449201'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd9202'),
        conversationId: CONV_ID,
        serverSeq: 1,
        senderId: SHU,
        senderKind: 'bot',
        senderBotId: BOT_OPEN,
        kind: 'text',
        body: '## Release status\n\n- **Group Chat**: Configurable width & text size ready.',
        createdAt: '2026-12-08T18:10:00.000Z',
        state: 'sent',
        failureReason: null
      }

      const { container } = render(
        <TooltipProvider>
          <UnifiedGroupChatView
            group={GROUP}
            accountId={SHU}
            messages={[botReply]}
            localBots={[]}
            onSend={vi.fn()}
            onRetry={vi.fn()}
            onDiscard={vi.fn()}
            onManageMembers={vi.fn()}
          />
        </TooltipProvider>
      )

      const chatRoot = container.querySelector<HTMLElement>('[data-native-chat-root="true"]')
      expect(chatRoot).not.toBeNull()
      expect(chatRoot?.style.getPropertyValue('--chat-content-max-width')).toBe('46rem')
      expect(chatRoot?.style.getPropertyValue('--chat-font-size')).toBe('13px')

      const transcriptCol = container.querySelector<HTMLElement>('[data-group-transcript-column]')
      const composerCol = container.querySelector<HTMLElement>('[data-group-composer-column]')
      expect(transcriptCol?.className).toContain('max-w-(--chat-content-max-width)')
      expect(composerCol?.className).toContain('max-w-(--chat-content-max-width)')
      expect(transcriptCol?.className).not.toContain('max-w-[800px]')
      expect(composerCol?.className).not.toContain('max-w-[800px]')

      // Header mounts the borderless floating Chat settings button beside Manage members.
      const header = container.querySelector<HTMLElement>('[data-unified-group-header]')
      expect(header).not.toBeNull()
      expect(header?.className).toContain('absolute')
      expect(header?.className).toContain('pointer-events-none')
      expect(header?.className).not.toContain('border-b')
      const settingsBtn = screen.getByRole('button', { name: 'Chat settings' })
      expect(header?.contains(settingsBtn)).toBe(true)
      expect(settingsBtn.className).not.toContain('pane-title-split-trigger')

      // Switch Width -> Wide -> Full -> Comfortable and adjust Text size.
      fireEvent.keyDown(settingsBtn, { key: 'ArrowDown' })
      fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Wide' }))
      await waitFor(() => {
        expect(chatRoot?.style.getPropertyValue('--chat-content-max-width')).toBe('60rem')
      })

      fireEvent.keyDown(settingsBtn, { key: 'ArrowDown' })
      fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Full' }))
      await waitFor(() => {
        expect(chatRoot?.style.getPropertyValue('--chat-content-max-width')).toBe('none')
      })

      fireEvent.keyDown(settingsBtn, { key: 'ArrowDown' })
      fireEvent.click(await screen.findByRole('menuitem', { name: /Increase font size/i }))
      await waitFor(() => {
        expect(chatRoot?.style.getPropertyValue('--chat-font-size')).toBe('14px')
      })

      fireEvent.keyDown(settingsBtn, { key: 'ArrowDown' })
      fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Comfortable' }))
      await waitFor(() => {
        expect(chatRoot?.style.getPropertyValue('--chat-content-max-width')).toBe('46rem')
      })

      // Narrow-pane guard: hover action pill is out-of-flow and Bot Markdown column uses full width.
      const hoverBar = container.querySelector<HTMLElement>('[data-message-hover-actions]')
      expect(hoverBar?.className).toContain('absolute')
      expect(hoverBar?.className).not.toContain('shrink-0')
      expect(container.querySelector('[data-message-bubble-wrapper]')?.className).toContain(
        'max-w-full'
      )
    } finally {
      act(() => {
        useAppStore.setState({
          settings: previousSettings,
          updateSettings: previousUpdateSettings
        })
      })
    }
  })

  it('keeps closed badge and floating top-right controls borderless and below thread sub-bars', () => {
    const onManageMembers = vi.fn()
    const closedGroup: GroupConversationView = {
      ...GROUP,
      closedAt: '2026-12-08T12:00:00Z',
      closedByAccountId: SHU
    }

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={closedGroup}
          accountId={SHU}
          messages={[]}
          localBots={[]}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={onManageMembers}
        />
      </TooltipProvider>
    )

    const closedHeader = container.querySelector<HTMLElement>('[data-unified-group-header]')
    expect(closedHeader).not.toBeNull()
    expect(closedHeader?.className).toContain('absolute')
    expect(closedHeader?.className).toContain('pointer-events-none')
    expect(closedHeader?.className).not.toContain('border-b')
    expect(closedHeader?.textContent).toContain('Closed')
    expect(closedHeader?.querySelector('[data-unified-group-new-thread]')).toBeNull()
    expect(closedHeader?.querySelector('button[aria-label="Manage members"]')).not.toBeNull()
    expect(closedHeader?.querySelector('button[aria-label="Chat settings"]')).not.toBeNull()

    // In an open group, creating a thread activates it without rendering redundant extra thread sub-bars.
    rerender(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={SHU}
          messages={[]}
          localBots={[]}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={onManageMembers}
        />
      </TooltipProvider>
    )
    const newThreadBtn = container.querySelector<HTMLButtonElement>(
      '[data-unified-group-new-thread]'
    )!
    expect(newThreadBtn).not.toBeNull()
    fireEvent.click(newThreadBtn)

    expect(container.querySelector('[data-group-thread-strip]')).toBeNull()
    expect(container.querySelector('[data-thread-anchor-banner]')).toBeNull()
    expect(container.querySelector('[data-unified-group-header]')).not.toBeNull()
  })

  it('drops departed members and bots from pending send mentions and composer mention hints', () => {
    const groupAfterLinLeft: GroupConversationView = {
      ...GROUP,
      members: GROUP.members.map((m) =>
        m.accountId === LIN ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:10:00Z' } : m
      )
    }
    const hints = buildGroupMentionHints(groupAfterLinLeft, SHU)
    expect(hints.some((h) => h.kind === 'person' && h.label === 'Lin')).toBe(false)
    expect(hints.some((h) => h.kind === 'bot' && h.label === 'Removed helper')).toBe(false)
    expect(hints.some((h) => h.kind === 'bot' && h.label === 'Remember anything')).toBe(true)

    const resolved = resolveGroupMentionsForSend({
      trimmed: '@Lin @Removed helper @Remember anything hello',
      pendingMentions: [
        { kind: 'person', accountId: LIN, label: 'Lin' },
        { kind: 'bot', botId: BOT_LEFT, label: 'Removed helper' },
        { kind: 'bot', botId: BOT_OPEN, label: 'Remember anything' }
      ],
      group: groupAfterLinLeft,
      selfAccountId: SHU
    })
    expect(resolved).toEqual([{ kind: 'bot', botId: BOT_OPEN, label: 'Remember anything' }])
  })
})

describe('group invitation from the composer', () => {
  const id = BotIdSchema.parse(LOCAL_BOT.id)
  const joined: GroupConversationView = {
    ...GROUP,
    botMembers: [
      ...GROUP.botMembers,
      { ...GROUP.botMembers[0]!, botId: id, displayName: LOCAL_BOT.name, hostOnline: false }
    ]
  }

  function show() {
    snapshot = {
      status: 'ready',
      accountId: SHU,
      conversationsByPeer: {},
      groups: [GROUP],
      revision: 1,
      reachable: true,
      realtimeConnected: true,
      botDirectory: {
        syncState: 'ready',
        registeredLocalIds: [id],
        blockedBy: null,
        failure: null,
        off: false
      }
    }
    const onSend = vi.fn()
    const view = (group: GroupConversationView) => (
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={SHU}
          localBots={[LOCAL_BOT]}
          messages={[]}
          initialDraft="Ask @Plan"
          onSend={onSend}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={vi.fn()}
        />
      </TooltipProvider>
    )
    const result = render(view(GROUP))
    const input = result.container.querySelector<HTMLTextAreaElement>(
      '[data-group-composer-column] textarea'
    )!
    return { input, onSend, update: (group: GroupConversationView) => result.rerender(view(group)) }
  }

  it('keeps active, last-offline members selectable during sync failure and retries inline', async () => {
    const { update } = show()
    if (snapshot.status !== 'ready') {
      throw new Error('Expected an active conversation')
    }
    const ready = snapshot
    snapshot = {
      ...ready,
      botDirectory: {
        syncState: 'failed',
        registeredLocalIds: [],
        blockedBy: null,
        failure: 'network',
        off: false
      }
    }
    update(GROUP)
    expect(screen.queryByRole('option')).toBeNull()
    expect(screen.getByText(/Check your connection/)).toBeTruthy()
    expect(refresh).toHaveBeenCalledWith(SHU, false)
    fireEvent.click(screen.getByText('Retry'))
    expect(refresh).toHaveBeenCalledWith(SHU, true)
    update(joined)
    expect(screen.getByRole('option', { name: /Last seen offline/ }).hasAttribute('disabled')).toBe(
      false
    )
    snapshot = ready
    update(GROUP)
    expect(await screen.findByRole('option', { name: /Invite & mention/ })).toBeTruthy()
  })

  it('drops a tracked bot when permission is revoked before send', () => {
    expect(
      resolveGroupMentionsForSend({
        trimmed: '@Private notes',
        group: GROUP,
        selfAccountId: LIN,
        pendingMentions: [{ kind: 'bot', botId: BOT_OWNER_ONLY, label: 'Private notes' }]
      })
    ).toBeUndefined()
  })

  it('requires consent and active membership before tracking an invitation', async () => {
    invite.mockResolvedValue({ ok: true, value: joined })
    const { input, update, onSend } = show()
    fireEvent.compositionStart(input)
    expect(screen.queryByRole('option')).toBeNull()
    fireEvent.compositionEnd(input)
    fireEvent.click(screen.getByRole('option', { name: /Invite & mention/ }))
    expect(invite).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Only I can mention it'))
    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({
        conversationId: CONV_ID,
        botId: id,
        mentionableBy: 'owner'
      })
    )
    expect(input.value).toBe('Ask @Plan')
    update(joined)
    await waitFor(() => expect(input.value).toBe('Ask @Planner '))
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend.mock.calls[0]?.[1]).toEqual([{ kind: 'bot', botId: id, label: 'Planner' }])
    expect(onSend.mock.calls[0]?.[2]).not.toHaveProperty('auto_invite_permissions')
  })

  it('keeps the draft intact when canceled or refused', async () => {
    invite.mockResolvedValue({ ok: false, error: { kind: 'refused', reason: 'forbidden' } })
    const { input } = show()
    fireEvent.click(screen.getByRole('option', { name: /Invite & mention/ }))
    fireEvent.click(screen.getByText('Cancel'))
    expect(invite).not.toHaveBeenCalled()
    expect(input.value).toBe('Ask @Plan')
    fireEvent.click(screen.getByRole('option', { name: /Invite & mention/ }))
    fireEvent.click(screen.getByText('All members'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(invite).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      botId: id,
      mentionableBy: 'members'
    })
    expect(input.value).toBe('Ask @Plan')
  })

  it('does not include invite actions in everyone or manual resolution', () => {
    expect(
      resolveGroupMentionsForSend({
        trimmed: '@Planner',
        group: GROUP,
        selfAccountId: SHU,
        pendingMentions: []
      })
    ).toBeUndefined()
    const options = buildUnifiedGroupMentionCandidates(GROUP, SHU, '', [
      LOCAL_BOT,
      { ...LOCAL_BOT, id: 'paused', paused: true }
    ])
    expect(options.filter((item) => item.kind === 'bot' && item.needsInvite)).toHaveLength(1)
    expect(buildGroupMentionHints(GROUP, SHU).some((hint) => hint.label === 'Planner')).toBe(false)
    expect(buildUnifiedGroupMentionCandidates(joined, SHU, 'plan', [LOCAL_BOT])).toHaveLength(1)
  })

  it.each(['\u8bf7@', '\u8bf7\uff20', '\uff20', '\u3002@'])(
    'recognizes East Asian boundaries with %s',
    (prefix) => {
      const text = `${prefix}Planner`
      expect(extractMentionQuery(text, text.length)?.query).toBe('Planner')
      expect(
        resolveGroupMentionsForSend({
          trimmed: `${text}\uff0c`,
          group: joined,
          selfAccountId: SHU,
          pendingMentions: []
        })
      ).toEqual([{ kind: 'bot', botId: id, label: 'Planner' }])
      expect(extractMentionQuery('mail@example', 12)).toBeNull()
    }
  )
})
