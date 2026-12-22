// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotChatLine } from '@/components/bots/BotChatTreeGroup'
import { BotHoverLatestLine, BotRowLineText } from '@/components/bots/BotRowActivityLine'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { PersonSidebarRow } from '@/components/people/PersonSidebarRow'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { buildNotificationOptions } from '../../../../shared/notifications/notification-options'

vi.mock('@/components/conversations/use-conversation-sidebar-tree', () => ({
  useConversationSidebarTree: () => ({
    originKey: 'origin',
    items: [],
    hasChildren: false,
    hasActiveVisibleChild: false,
    expanded: false,
    toggleExpanded: () => {},
    counts: { needsYou: 0, working: 0, waiting: 0, done: 0 }
  })
}))

const ME = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const PEER = AccountIdSchema.parse('acct_5d884990581e4edf822a8bc5c99e2dfa')
const GROUP_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: BotChatLine reads only id/name.
const SAMPLE_BOT = { id: 'bot-tomorrow', name: 'Tomorrow' } as unknown as Bot

afterEach(cleanup)

describe('sidebar rows and notifications strip raw and truncated Markdown defensively', () => {
  it('BotRowLineText, BotHoverLatestLine, and BotChatLine strip raw Markdown and truncated prefixes', () => {
    const { rerender } = render(
      <p data-testid="bot-line">
        <BotRowLineText
          line={{ kind: 'activity', place: null, text: '**Verification result: PA…', at: 100 }}
          now={200}
        />
      </p>
    )
    expect(screen.getByTestId('bot-line').textContent).toBe('Verification result: PA…')

    rerender(
      <p data-testid="bot-line">
        <BotRowLineText
          line={{
            kind: 'activity',
            place: { source: null, label: 'C UFishAI' },
            text: '### Curren...',
            at: 100
          }}
          now={200}
        />
      </p>
    )
    expect(screen.getByTestId('bot-line').textContent).toBe('Curren... · in C UFishAI')

    rerender(
      <p data-testid="bot-line">
        <BotRowLineText
          line={{
            kind: 'activity',
            place: null,
            text: '[Fix Tauri v2 Knotport.app lan...',
            at: 100
          }}
          now={200}
        />
      </p>
    )
    expect(screen.getByTestId('bot-line').textContent).toBe('Fix Tauri v2 Knotport.app lan...')

    rerender(
      <p data-testid="bot-line">
        <BotRowLineText
          line={{ kind: 'activity', place: null, text: '[WIP] Fix bug', at: 100 }}
          now={200}
        />
      </p>
    )
    expect(screen.getByTestId('bot-line').textContent).toBe('[WIP] Fix bug')

    rerender(
      <div data-testid="bot-hover">
        <BotHoverLatestLine
          line={{
            kind: 'activity',
            place: null,
            text: '**Check** `session_tool_caller_unavailable` via [docs](https://example.com)',
            at: 100
          }}
          now={100 + 5 * 60_000}
        />
      </div>
    )
    expect(screen.getByTestId('bot-hover').textContent).toBe(
      '5 minutes ago · Check session_tool_caller_unavailable via docs'
    )

    const chat: BotChatTreeChat = {
      chatId: 'c1',
      title: '## **Release**',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1,
      unread: false,
      closed: false,
      preview: '**Verification result: PA…',
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    rerender(
      <p data-testid="bot-chat-line">
        <BotChatLine bot={SAMPLE_BOT} chat={chat} folded={false} liveAtEnd />
      </p>
    )
    expect(screen.getByTestId('bot-chat-line').textContent).toBe('Verification result: PA…')
  })

  it('PersonSidebarRow strips raw Markdown in contact last-message preview title', () => {
    const { container } = render(
      <TooltipProvider>
        <PersonSidebarRow
          contact={{
            id: PEER,
            name: 'Alice Park',
            handle: '@alice',
            face: { kind: 'generated', seed: PEER },
            presence: { kind: 'online' },
            agentsAllowed: true,
            lastMessage: {
              sender: 'peer',
              text: '### **Review** [PR #42](https://example.com/pr/42) for `foo_bar`',
              createdAt: 1_000,
              state: 'sent'
            }
          }}
          accountId={ME}
          now={2_000}
          onOpen={() => {}}
        />
      </TooltipProvider>
    )
    const row = container.querySelector('[data-person-row]')
    expect(row?.getAttribute('title')).toContain('Review PR #42 for foo_bar')
    expect(row?.getAttribute('title')).not.toContain('###')
    expect(row?.getAttribute('title')).not.toContain('**')
  })

  it('UnifiedGroupRow strips raw Markdown in group subtitle preview', () => {
    const group: GroupConversationView = {
      id: GROUP_ID,
      kind: 'group',
      title: 'Workspace cleanup',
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
          displayName: 'Sam York',
          avatarUrl: null,
          role: 'owner',
          membershipState: 'active',
          lastDeliveredSequence: 1,
          lastReadSequence: 1,
          joinedAt: '2026-12-09T04:05:10Z',
          leftAt: null
        }
      ],
      botMembers: [],
      latestSequence: 1,
      deliveredSequence: 1,
      readSequence: 1,
      unreadCount: 0,
      needsYouCount: 0,
      lastMessage: {
        clientId: ClientMessageIdSchema.parse('0193a600-0000-7000-8000-000000000099'),
        senderId: PEER,
        senderKind: 'bot',
        senderBotId: null,
        kind: 'text',
        body: '### **Current status**: `foo_bar` — see [report](item:120)',
        createdAt: '2026-12-09T04:05:10Z',
        serverSeq: 1,
        state: 'sent'
      },
      sidebarOrder: null,
      updatedAt: '2026-12-09T04:05:10Z'
    }

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={group}
          accountId={ME}
          localBots={[]}
          isActive={false}
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )
    expect(container.textContent).toContain('Current status: foo_bar — see report')
    expect(container.textContent).not.toContain('###')
    expect(container.textContent).not.toContain('**')
  })

  it('buildNotificationOptions strips raw Markdown from OS notification bodies', () => {
    const options = buildNotificationOptions({
      source: 'agent-task-complete',
      agentType: 'claude',
      agentState: 'done',
      worktreeLabel: 'Tomorrow',
      agentLastAssistantMessage:
        '**Verification result: PASS** in `foo_bar_baz`\n### Next\n- Ship it'
    })
    expect(options.body).toBe('Verification result: PASS in foo_bar_baz Next Ship it')
  })
})
