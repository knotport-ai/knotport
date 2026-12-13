// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { PrivateModeChatPane } from '@/components/people/private-mode/PrivateModeChatPane'
import type { PrivateModeClient } from '@/components/people/private-mode/private-mode-rpc'
import type { PrivateChatMessage } from '@/components/people/private-mode/private-mode-types'
import { useAppStore } from '@/store'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import {
  clearPersistedConversationThreads,
  deriveThreadTitleFromSnippet,
  stripMarkdownForPlainText
} from '@/store/slices/ui/conversation-threads'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { resetConversationMessageStateForTest } from './conversation-message-state-store'
import {
  buildQuotedMessageMetadata,
  buildThreadMessageMetadata,
  extractMessageQuote,
  extractMessageThreadId
} from './message-quote-model'

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  readBots: () => []
}))

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))

vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: null, groups: [] })
}))

vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready',
      accountId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
      contacts: [],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const RIYA = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_scout')

function makeGroup(): GroupConversationView {
  return {
    id: GROUP_ID,
    kind: 'group',
    title: 'C UFishAI & nextknotport',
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
}

function makeMessage(
  overrides: Omit<Partial<MessageView>, 'clientId'> & { clientId: string; body: string }
): MessageView {
  return {
    serverId: null,
    serverSeq: null,
    conversationId: GROUP_ID,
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

beforeEach(() => {
  resetConversationMessageStateForTest()
  clearPersistedConversationThreads()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  resetConversationMessageStateForTest()
  clearPersistedConversationThreads()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('Unified Group threads (New thread, Rename thread, Delete thread)', () => {
  it('shows New thread in UnifiedGroupRow context menu, creates/renames/deletes threads in sidebar with persistence', async () => {
    const group = makeGroup()
    const originKey = conversationOriginKey({
      kind: 'group',
      accountId: ME,
      originId: GROUP_ID
    })
    const onSelect = vi.fn()
    const onThreadActivated = vi.fn()

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={group}
          accountId={ME}
          localBots={[]}
          isActive
          onSelect={onSelect}
          onManageMembers={() => {}}
          onThreadActivated={onThreadActivated}
        />
      </TooltipProvider>
    )

    const row = container.querySelector(`[data-unified-group-row="${GROUP_ID}"]`)!
    fireEvent.contextMenu(row)

    const newThreadItem = await screen.findByText('New thread')
    expect(newThreadItem).toBeTruthy()
    expect(screen.getByText('Manage members…')).toBeTruthy()

    fireEvent.click(newThreadItem)

    expect(onThreadActivated).toHaveBeenCalledTimes(1)
    const threadsAfterCreate = useAppStore.getState().conversationThreadsByKey[originKey] ?? []
    expect(threadsAfterCreate).toHaveLength(1)
    const createdThread = threadsAfterCreate[0]!
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBe(createdThread.id)

    // Sidebar subtree automatically expands and lists the new thread.
    const threadRow = await waitFor(() =>
      container.querySelector(`[data-conversation-thread-row="${createdThread.id}"]`)
    )
    expect(threadRow).not.toBeNull()

    // Right-click thread row -> Rename thread edits inline with zero modal dialog.
    fireEvent.contextMenu(threadRow!)
    const renameItem = await screen.findByText('Rename thread')
    expect(screen.getByText('Delete thread')).toBeTruthy()
    fireEvent.click(renameItem)
    expect(document.querySelector('[data-rename-thread-dialog]')).toBeNull()

    const renameInput = await waitFor(() => {
      const input = threadRow!.querySelector('input')
      expect(input).not.toBeNull()
      return input!
    })
    fireEvent.change(renameInput, { target: { value: 'Release checklist' } })
    fireEvent.keyDown(renameInput, { key: 'Enter' })

    await waitFor(() => {
      const updated = useAppStore.getState().conversationThreadsByKey[originKey]?.[0]
      expect(updated?.title).toBe('Release checklist')
    })

    // Persisted in localStorage.
    const persisted = JSON.parse(
      window.localStorage.getItem('knotport:conversation-threads:v1') ?? '{}'
    ) as Record<string, { title: string }[]>
    expect(persisted[originKey]?.[0]?.title).toBe('Release checklist')

    // Right-click thread row -> Delete thread -> Confirm -> falls back to main room.
    fireEvent.contextMenu(threadRow!)
    fireEvent.click(await screen.findByText('Delete thread'))
    const confirmDelete = await screen.findByRole('button', { name: 'Delete thread' })
    fireEvent.click(confirmDelete)

    await waitFor(() => {
      expect(useAppStore.getState().conversationThreadsByKey[originKey]).toBeUndefined()
      expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBeNull()
    })
  })

  it('supports New thread button in UnifiedGroupHeader, thread switching, and thread-scoped sends', async () => {
    const group = makeGroup()
    const onSend = vi.fn()
    const mainMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000001',
      senderId: RIYA,
      body: 'Main room message'
    })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[mainMsg]}
          localBots={[]}
          onSend={onSend}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    const newThreadBtn = container.querySelector('[data-unified-group-new-thread]')!
    expect(newThreadBtn).not.toBeNull()
    fireEvent.click(newThreadBtn)

    // No redundant thread switcher strip or bordered thread header bar is rendered; main room message is scoped out of the new thread.
    expect(container.querySelector('[data-group-thread-strip]')).toBeNull()
    expect(container.querySelector('[data-thread-anchor-banner]')).toBeNull()
    expect(screen.queryByText('Main room message')).toBeNull()

    // Sending inside the thread stamps metadata.thread.id and title.
    const textarea = container.querySelector('textarea')!
    fireEvent.change(textarea, { target: { value: 'Inside topic thread' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(onSend).toHaveBeenCalledTimes(1)
    const sentMetadata = onSend.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    const originKey = conversationOriginKey({ kind: 'group', accountId: ME, originId: GROUP_ID })
    const activeThreadId = useAppStore.getState().activeConversationThreadByKey[originKey]
    expect(extractMessageThreadId(sentMetadata)).toBe(activeThreadId)

    // Switching back to Main room via store/tab selection reveals mainMsg again.
    act(() => {
      useAppStore
        .getState()
        .selectConversationThread(
          { kind: 'group', accountId: ME, originId: GROUP_ID, conversationId: GROUP_ID },
          null
        )
    })
    expect(screen.getByText('Main room message')).toBeTruthy()
  })
})

describe('Full message context menu, Quote, Open discussion, Pin, Select, Report & Delete', () => {
  it('renders all full message context menu actions on peer messages and hides Report on own messages', async () => {
    const group = makeGroup()
    const peerMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000010',
      senderId: RIYA,
      body: 'Can we ship tonight?'
    })
    const ownMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000011',
      senderId: ME,
      body: 'Yes, final check is green.'
    })

    render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[peerMsg, ownMsg]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Peer message shows full Image #2 menu + Hand off to agent.
    fireEvent.contextMenu(screen.getByText('Can we ship tonight?'))
    expect(await screen.findByText('Quote')).toBeTruthy()
    expect(screen.getByText('Open discussion')).toBeTruthy()
    expect(screen.getByText('Copy')).toBeTruthy()
    expect(screen.getByText('Forward')).toBeTruthy()
    expect(screen.getByText('Hand off to agent')).toBeTruthy()
    expect(screen.getByText('Pin')).toBeTruthy()
    expect(screen.getByText('Select')).toBeTruthy()
    expect(screen.getByText('Report')).toBeTruthy()
    expect(screen.getByText('Delete')).toBeTruthy()

    // Own message hides Report while keeping all other actions.
    fireEvent.contextMenu(screen.getByText('Yes, final check is green.'))
    expect(await screen.findByText('Quote')).toBeTruthy()
    expect(screen.getByText('Open discussion')).toBeTruthy()
    expect(screen.getByText('Copy')).toBeTruthy()
    expect(screen.getByText('Forward')).toBeTruthy()
    expect(screen.getByText('Hand off to agent')).toBeTruthy()
    expect(screen.getByText('Pin')).toBeTruthy()
    expect(screen.getByText('Select')).toBeTruthy()
    expect(screen.queryByText('Report')).toBeNull()
    expect(screen.getByText('Delete')).toBeTruthy()
  })

  it('quotes a message, sends quote metadata, renders clickable quote header, and highlights target on click', async () => {
    const group = makeGroup()
    const onSend = vi.fn()
    const msg1 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000020',
      senderId: RIYA,
      body: 'Deploy window opens at 6pm'
    })
    const quotedReply = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000021',
      senderId: ME,
      body: 'Confirmed, ready for 6pm.',
      metadata: buildQuotedMessageMetadata({
        messageId: msg1.clientId,
        authorName: 'Riya Patel',
        snippet: msg1.body,
        senderKind: 'person'
      })
    })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[msg1, quotedReply]}
          localBots={[]}
          onSend={onSend}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Clicking the clickable quote header inside quotedReply highlights msg1 with a borderless soft wash.
    vi.useFakeTimers()
    try {
      const quoteHeader = container.querySelector(`[data-message-quote-header="${msg1.clientId}"]`)!
      expect(quoteHeader).not.toBeNull()
      fireEvent.click(quoteHeader)
      const targetRow = container.querySelector(`[data-native-chat-message-id="${msg1.clientId}"]`)!
      expect(targetRow.getAttribute('data-message-highlighted')).toBe('true')
      expect(targetRow.className).toContain('bg-callout-note/[0.09]')
      expect(targetRow.className).toContain('transition-colors')
      expect(targetRow.className).toContain('duration-700')
      expect(targetRow.className).toContain('rounded-lg')
      expect(targetRow.className).not.toMatch(/\bring-1\b|\bring-primary\b|\bborder\b/)

      // Highlight cleans up automatically after the transient wash window.
      act(() => {
        vi.advanceTimersByTime(1700)
      })
      expect(targetRow.getAttribute('data-message-highlighted')).toBeNull()
      expect(targetRow.className).not.toContain('bg-callout-note/[0.09]')
    } finally {
      vi.useRealTimers()
    }

    // Right-click -> Quote sets preview bar above composer & sends metadata.quote.
    const msg1Row = container.querySelector(`[data-native-chat-message-id="${msg1.clientId}"]`)!
    fireEvent.contextMenu(msg1Row)
    fireEvent.click(await screen.findByText('Quote'))
    expect(container.querySelector('[data-conversation-quote-preview]')).not.toBeNull()

    const textarea = container.querySelector('textarea')!
    fireEvent.change(textarea, { target: { value: 'Sounds good!' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(onSend).toHaveBeenCalledTimes(1)
    const sentMeta = onSend.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    const parsedQuote = extractMessageQuote(sentMeta)
    expect(parsedQuote?.messageId).toBe(msg1.clientId)
    expect(parsedQuote?.authorName).toBe('Riya Patel')
    expect(parsedQuote?.snippet).toBe('Deploy window opens at 6pm')
    expect(container.querySelector('[data-conversation-quote-preview]')).toBeNull()
  })

  it('supports Open discussion anchored to a message without duplicating existing discussion threads', async () => {
    const group = makeGroup()
    const msg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000030',
      senderId: RIYA,
      body: 'Let us discuss database sharding strategy'
    })
    const originKey = conversationOriginKey({ kind: 'group', accountId: ME, originId: GROUP_ID })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[msg]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    fireEvent.contextMenu(screen.getByText('Let us discuss database sharding strategy'))
    fireEvent.click(await screen.findByText('Open discussion'))

    const threads = useAppStore.getState().conversationThreadsByKey[originKey] ?? []
    expect(threads).toHaveLength(1)
    expect(threads[0]?.anchorMessageId).toBe(msg.clientId)
    expect(container.querySelector('[data-group-thread-strip]')).toBeNull()
    expect(container.querySelector('[data-thread-anchor-banner]')).toBeNull()
    expect(container.querySelector(`[data-thread-anchor-quote="${threads[0]!.id}"]`)).not.toBeNull()

    // Return to main room via inline anchor quote -> anchored message renders clickable inline discussion link chip.
    fireEvent.click(container.querySelector('[data-thread-anchor-jump]')!)
    const discussionLink = container.querySelector<HTMLButtonElement>(
      `[data-message-discussion-link="${threads[0]!.id}"]`
    )
    expect(discussionLink).not.toBeNull()
    expect(discussionLink!.textContent).toContain('Open discussion')

    // Close thread tab from top strip -> inline link still re-opens and activates the thread tab.
    act(() => {
      useAppStore.getState().closeConversationThreadTab(originKey, threads[0]!.id)
    })
    expect(useAppStore.getState().closedConversationThreadTabsByKey[originKey]).toContain(
      threads[0]!.id
    )
    fireEvent.click(discussionLink!)
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBe(threads[0]!.id)
    expect(useAppStore.getState().closedConversationThreadTabsByKey[originKey]).not.toContain(
      threads[0]!.id
    )

    // Return to main room and trigger Open discussion on same message -> reuses existing thread.
    fireEvent.click(container.querySelector('[data-thread-anchor-jump]')!)
    fireEvent.contextMenu(
      container.querySelector(`[data-native-chat-message-id="${msg.clientId}"]`)!
    )
    fireEvent.click(
      await waitFor(() => {
        const item = document.querySelector<HTMLElement>('[data-message-menu-open-discussion]')
        expect(item).not.toBeNull()
        return item!
      })
    )
    expect(useAppStore.getState().conversationThreadsByKey[originKey]).toHaveLength(1)
  })

  it('strips raw Markdown from derived discussion titles and anchor banner excerpts, and shows reply count on inline discussion chip', () => {
    expect(
      stripMarkdownForPlainText(
        'Check **kordi.ai** and `knotport network` via [docs](https://kordi.ai)'
      )
    ).toBe('Check kordi.ai and knotport network via docs')
    expect(deriveThreadTitleFromSnippet('## Plan for **kordi.ai** `cli`')).toBe(
      'Plan for kordi.ai cli'
    )

    const group = makeGroup()
    const origin = {
      kind: 'group' as const,
      accountId: ME,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const anchorMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000031',
      senderId: RIYA,
      body: 'Cannot send **kordi.ai** details directly to `knotport network`'
    })

    let threadId = ''
    act(() => {
      const thread = useAppStore.getState().openMessageDiscussion(origin, {
        messageId: anchorMsg.clientId,
        authorName: 'Riya Patel',
        snippet: anchorMsg.body
      })
      threadId = thread.id
    })

    const threadReply1 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000032',
      senderId: ME,
      body: 'First reply in thread',
      metadata: buildThreadMessageMetadata({ id: threadId, anchorMessageId: anchorMsg.clientId })
    })
    const threadReply2 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000033',
      senderId: RIYA,
      body: 'Second reply in thread',
      metadata: buildThreadMessageMetadata({ id: threadId, anchorMessageId: anchorMsg.clientId })
    })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[anchorMsg, threadReply1, threadReply2]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Inline anchor context quote shows clean plain text without raw Markdown markers (and no redundant header bar).
    expect(container.querySelector('[data-thread-anchor-banner]')).toBeNull()
    const anchorQuote = container.querySelector(`[data-thread-anchor-quote="${threadId}"]`)!
    expect(anchorQuote).not.toBeNull()
    expect(anchorQuote.textContent).toContain('kordi.ai')
    expect(anchorQuote.textContent).toContain('knotport network')
    expect(anchorQuote.textContent).not.toContain('**')
    expect(anchorQuote.textContent).not.toContain('`')

    // Back to main room -> anchored message shows "2 replies · View thread" chip; clicking activates thread.
    fireEvent.click(container.querySelector('[data-thread-anchor-jump]')!)
    const chip = container.querySelector<HTMLButtonElement>(
      `[data-message-discussion-link="${threadId}"]`
    )!
    expect(chip).not.toBeNull()
    expect(chip.getAttribute('data-discussion-reply-count')).toBe('2')
    expect(chip.textContent).toContain('2 replies · View thread')

    fireEvent.click(chip)
    expect(container.querySelector(`[data-thread-anchor-quote="${threadId}"]`)).not.toBeNull()
  })

  it('pins, cycles multiple pinned messages, unpins, and persists across remounts', async () => {
    const group = makeGroup()
    const msg1 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000040',
      senderId: RIYA,
      body: 'First pinned note'
    })
    const msg2 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000041',
      senderId: ME,
      body: 'Second pinned note'
    })
    const groupView = (
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[msg1, msg2]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )
    const { container, unmount } = render(groupView)

    expect(container.querySelector('[data-conversation-pinned-bar]')).toBeNull()
    fireEvent.contextMenu(screen.getByText('First pinned note'))
    fireEvent.click(await screen.findByText('Pin'))
    expect(container.querySelector('[data-conversation-pinned-bar]')).not.toBeNull()
    expect(screen.getByText('Pinned message')).toBeTruthy()
    fireEvent.contextMenu(
      container.querySelector(`[data-native-chat-message-id="${msg1.clientId}"]`)!
    )
    expect(await screen.findByText('Unpin')).toBeTruthy()
    fireEvent.contextMenu(screen.getByText('Second pinned note'))
    fireEvent.click(await screen.findByText('Pin'))
    expect(screen.getByText('Pinned 1 of 2')).toBeTruthy()
    fireEvent.click(container.querySelector('[data-pinned-bar-cycle]')!)
    expect(screen.getByText('Pinned 2 of 2')).toBeTruthy()

    unmount()
    const remounted = render(groupView)
    expect(remounted.container.querySelector('[data-conversation-pinned-bar]')).not.toBeNull()
    fireEvent.click(remounted.container.querySelector('[data-pinned-bar-unpin]')!)
    fireEvent.click(remounted.container.querySelector('[data-pinned-bar-unpin]')!)
    expect(remounted.container.querySelector('[data-conversation-pinned-bar]')).toBeNull()
  })

  it('supports Multi-Select batch Copy, Forward, Delete, Escape cancel, and Delete persistence', async () => {
    const group = makeGroup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const msg1 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000050',
      senderId: RIYA,
      body: 'Alpha line'
    })
    const msg2 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000051',
      senderId: ME,
      body: 'Beta line'
    })
    const msg3 = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000052',
      senderId: RIYA,
      body: 'Gamma line'
    })

    const { container, unmount } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[msg1, msg2, msg3]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Enter multi-select via context menu.
    fireEvent.contextMenu(screen.getByText('Alpha line'))
    fireEvent.click(await screen.findByText('Select'))
    expect(container.querySelector('[data-conversation-selection-bar]')).not.toBeNull()
    expect(screen.getByText('1 selected')).toBeTruthy()

    // Click second row to select 2 messages.
    fireEvent.click(container.querySelector(`[data-native-chat-message-id="${msg2.clientId}"]`)!)
    expect(screen.getByText('2 selected')).toBeTruthy()

    // Batch Copy writes formatted transcript and exits selection mode.
    fireEvent.click(container.querySelector('[data-selection-copy]')!)
    expect(writeText).toHaveBeenCalledWith('Riya Patel: Alpha line\n\nYou: Beta line')
    expect(container.querySelector('[data-conversation-selection-bar]')).toBeNull()

    // Batch Forward opens ForwardMessageDialog with combined selected text.
    fireEvent.contextMenu(screen.getByText('Alpha line'))
    fireEvent.click(await screen.findByText('Select'))
    fireEvent.click(container.querySelector(`[data-native-chat-message-id="${msg2.clientId}"]`)!)
    fireEvent.click(container.querySelector('[data-selection-forward]')!)
    expect(await screen.findByText('Forward message')).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })

    // Report dialog opens for peer message and submits cleanly.
    fireEvent.contextMenu(screen.getByText('Alpha line'))
    fireEvent.click(await screen.findByText('Report'))
    expect(await screen.findByText('Report message')).toBeTruthy()
    fireEvent.click(document.querySelector('[data-confirm-report-message]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-report-message-dialog]')).toBeNull()
    })

    // Enter multi-select again and press Escape to cancel.
    fireEvent.contextMenu(screen.getByText('Alpha line'))
    fireEvent.click(await screen.findByText('Select'))
    expect(container.querySelector('[data-conversation-selection-bar]')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-conversation-selection-bar]')).toBeNull()

    // Enter multi-select, pick msg1 & msg2, and batch Delete.
    fireEvent.contextMenu(screen.getByText('Alpha line'))
    fireEvent.click(await screen.findByText('Select'))
    fireEvent.click(container.querySelector(`[data-native-chat-message-id="${msg2.clientId}"]`)!)
    fireEvent.click(container.querySelector('[data-selection-delete]')!)

    expect(screen.queryByText('Alpha line')).toBeNull()
    expect(screen.queryByText('Beta line')).toBeNull()
    expect(screen.getByText('Gamma line')).toBeTruthy()

    // Deletion persists across remount.
    unmount()
    render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[msg1, msg2, msg3]}
          localBots={[]}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )
    expect(screen.queryByText('Alpha line')).toBeNull()
    expect(screen.queryByText('Beta line')).toBeNull()
    expect(screen.getByText('Gamma line')).toBeTruthy()
  })

  it('wires full message context menu (Quote, Pin, Select, Delete) inside PrivateModeChatPane', async () => {
    const sendPrivateMessage = vi.fn().mockResolvedValue({
      message: {
        messageId: 'pm-2',
        peerEndpointId: 'person:riya:primary',
        direction: 'outgoing',
        senderEndpointId: 'person:me:primary',
        recipientEndpointId: 'person:riya:primary',
        body: 'Private reply',
        replyToMessageId: 'pm-1',
        envelopeId: 'env-2',
        deliveryState: 'sent',
        transport: 'direct_lan',
        createdAt: '2026-12-08T00:01:00Z'
      } satisfies PrivateChatMessage,
      activeTransport: 'direct_lan',
      delivered: true
    })
    const mockClient: PrivateModeClient = {
      getStatus: vi.fn(),
      listPrivateMessages: vi.fn().mockResolvedValue([]),
      sendPrivateMessage,
      sendPrivateFile: vi.fn(),
      getSafetyFingerprint: vi.fn(),
      verifyPeerKey: vi.fn()
    }
    const initialMessages: PrivateChatMessage[] = [
      {
        messageId: 'pm-1',
        peerEndpointId: 'person:riya:primary',
        direction: 'incoming',
        senderEndpointId: 'person:riya:primary',
        recipientEndpointId: 'person:me:primary',
        body: 'Top secret note',
        replyToMessageId: null,
        envelopeId: 'env-1',
        deliveryState: 'received',
        transport: 'direct_lan',
        createdAt: '2026-12-08T00:00:00Z'
      }
    ]
    const { container } = render(
      <TooltipProvider>
        <PrivateModeChatPane
          person={{
            id: RIYA,
            name: 'Riya Patel',
            handle: '@riya',
            face: { kind: 'generated', seed: 'riya' }
          }}
          accountId={ME}
          peerEndpointId="person:riya:primary"
          status={{
            localEndpointId: 'person:me:primary',
            activeTransport: 'direct_lan',
            trustState: 'VERIFIED',
            pendingOutboxCount: 0
          }}
          client={mockClient}
          initialMessages={initialMessages}
          initialFiles={[]}
          safetyDialogOpen={false}
          onSafetyDialogOpenChange={() => {}}
        />
      </TooltipProvider>
    )

    // Right-click private message -> full menu appears.
    fireEvent.contextMenu(screen.getByText('Top secret note'))
    expect(await screen.findByText('Quote')).toBeTruthy()
    expect(screen.getByText('Open discussion')).toBeTruthy()
    expect(screen.getByText('Copy')).toBeTruthy()
    expect(screen.getByText('Forward')).toBeTruthy()
    expect(screen.getByText('Hand off to agent')).toBeTruthy()
    expect(screen.getByText('Pin')).toBeTruthy()
    expect(screen.getByText('Select')).toBeTruthy()
    expect(screen.getByText('Delete')).toBeTruthy()

    // Quote & send passes replyToMessageId to sendPrivateMessage.
    fireEvent.click(screen.getByText('Quote'))
    expect(container.querySelector('[data-conversation-quote-preview]')).not.toBeNull()

    const textarea = container.querySelector('[data-private-composer-input]')!
    fireEvent.change(textarea, { target: { value: 'Private reply' } })
    await act(async () => {
      fireEvent.keyDown(textarea, { key: 'Enter' })
    })

    expect(sendPrivateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        peerEndpointId: 'person:riya:primary',
        body: 'Private reply',
        replyToMessageId: 'pm-1'
      })
    )

    // Clicking the quote header on pm-2 highlights pm-1 with the borderless soft wash (no outline ring).
    const privateQuoteHeader = container.querySelector('[data-message-quote-header="pm-1"]')!
    expect(privateQuoteHeader).not.toBeNull()
    fireEvent.click(privateQuoteHeader)
    const privateTarget = container.querySelector('[data-native-chat-message-id="pm-1"]')!
    expect(privateTarget.getAttribute('data-message-highlighted')).toBe('true')
    expect(privateTarget.className).toContain('bg-callout-note/[0.09]')
    expect(privateTarget.className).not.toMatch(/\bring-1\b|\bring-primary\b|\bborder\b/)

    // Opening a discussion on pm-1 shows ThreadAnchorBanner, and returning renders inline discussion link on pm-1.
    fireEvent.contextMenu(privateTarget)
    fireEvent.click(
      await waitFor(() => {
        const item = document.querySelector<HTMLElement>('[data-message-menu-open-discussion]')
        expect(item).not.toBeNull()
        return item!
      })
    )
    const privateOriginKey = conversationOriginKey({
      kind: 'people',
      accountId: ME,
      originId: RIYA
    })
    const privateThreads = useAppStore.getState().conversationThreadsByKey[privateOriginKey] ?? []
    expect(privateThreads).toHaveLength(1)
    const privateThread = privateThreads[0]!
    expect(privateThread.anchorMessageId).toBe('pm-1')
    expect(container.querySelector('[data-thread-anchor-banner]')).toBeNull()
    expect(
      container.querySelector(`[data-thread-anchor-quote="${privateThread.id}"]`)
    ).not.toBeNull()

    fireEvent.click(container.querySelector('[data-thread-anchor-jump]')!)
    const privateDiscussionChip = container.querySelector<HTMLButtonElement>(
      `[data-message-discussion-link="${privateThread.id}"]`
    )!
    expect(privateDiscussionChip).not.toBeNull()
    fireEvent.click(privateDiscussionChip)
    expect(useAppStore.getState().activeConversationThreadByKey[privateOriginKey]).toBe(
      privateThread.id
    )
  })
})
