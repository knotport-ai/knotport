// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ContactChatMessageRow } from '@/components/people/ContactChatMessageRow'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type GroupBotMemberView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  filterForwardTargets,
  formatForwardedMessageText,
  type ForwardTarget
} from './forward-message-format'
import { buildForwardedMessageMetadata, parseForwardedMessage } from './forwarded-message-model'
import { ForwardMessageDialog } from './ForwardMessageDialog'

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: toastMocks
}))

afterEach(() => {
  cleanup()
  toastMocks.success.mockClear()
  toastMocks.error.mockClear()
})

const BOT: Bot = {
  id: 'bot-1',
  name: 'Release Scout',
  hostId: 'local',
  agent: 'claude',
  folder: 'release-scout',
  folderWorkspaceId: 'fw-1',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  createdAt: 1,
  updatedAt: 1,
  chatSessionId: 'session-bot-1'
}

const GROUP: BotGroup = {
  id: 'group-1',
  name: 'Platform Squad',
  hostId: 'local',
  revision: 1,
  folder: 'platform',
  folderWorkspaceId: 'fw-group',
  createdAt: 1,
  speaking: 'when_mentioned',
  members: []
}

const SAMPLE_TARGETS: ForwardTarget[] = [
  {
    kind: 'bot',
    id: 'bot:local:bot-1',
    label: 'Release Scout',
    subtitle: 'Claude Code',
    bot: BOT,
    searchText: 'Release Scout Claude Code'
  },
  {
    kind: 'bot-group',
    id: 'bot-group:local:group-1',
    label: 'Platform Squad',
    subtitle: '2 bots',
    group: GROUP,
    searchText: 'Platform Squad'
  },
  {
    kind: 'person',
    id: 'person:acct_riya',
    label: 'Riya Patel',
    subtitle: '@riya',
    person: {
      id: AccountIdSchema.parse('acct_riya'),
      name: 'Riya Patel',
      handle: '@riya',
      face: { kind: 'generated', seed: 'riya' },
      presence: { kind: 'online' },
      agentsAllowed: true
    },
    searchText: 'Riya Patel @riya'
  },
  {
    kind: 'session',
    id: 'session:sess-1',
    label: 'Fix auth token refresh',
    subtitle: 'Codex · knotport',
    sessionId: 'sess-1',
    hostId: 'local',
    agent: 'codex',
    searchText: 'Fix auth token refresh Codex knotport'
  }
]

describe('forward-message helpers', () => {
  it('formats forwarded text with sender attribution and optional note', () => {
    expect(
      formatForwardedMessageText({
        text: 'Deploy passed on staging.',
        senderName: 'Riya Patel',
        sourceLabel: 'Platform Squad',
        note: 'FYI for tomorrow'
      })
    ).toBe(
      'FYI for tomorrow\n\nForwarded from Riya Patel (Platform Squad):\nDeploy passed on staging.'
    )

    expect(
      formatForwardedMessageText({
        text: 'Logs attached below.',
        senderName: 'Release Scout'
      })
    ).toBe('Forwarded from Release Scout:\nLogs attached below.')
  })

  it('filters targets across label and subtitle tokens', () => {
    expect(filterForwardTargets(SAMPLE_TARGETS, 'riya').map((t) => t.id)).toEqual([
      'person:acct_riya'
    ])
    expect(filterForwardTargets(SAMPLE_TARGETS, 'codex knotport').map((t) => t.id)).toEqual([
      'session:sess-1'
    ])
    expect(filterForwardTargets(SAMPLE_TARGETS, 'squad').map((t) => t.id)).toEqual([
      'bot-group:local:group-1'
    ])
  })
})

describe('ForwardMessageDialog', () => {
  it('lists Bots, Groups, People, and Recent sessions, filters on search, and dispatches with note and toast', async () => {
    const onDispatch = vi.fn(async () => {})
    const onOpenChange = vi.fn()

    render(
      <TooltipProvider>
        <ForwardMessageDialog
          open
          payload={{
            text: 'Check the regression test output before merging.',
            senderName: 'Riya Patel',
            sourceLabel: 'Riya Patel'
          }}
          onOpenChange={onOpenChange}
          targetsOverride={SAMPLE_TARGETS}
          onDispatch={onDispatch}
        />
      </TooltipProvider>
    )

    expect(screen.getByText('Bots')).toBeTruthy()
    expect(screen.getByText('Groups')).toBeTruthy()
    expect(screen.getByText('People')).toBeTruthy()
    expect(screen.getByText('Recent sessions')).toBeTruthy()
    expect(screen.getByText('Release Scout')).toBeTruthy()
    expect(screen.getByText('Platform Squad')).toBeTruthy()
    expect(screen.getByText('Riya Patel')).toBeTruthy()
    expect(screen.getByText('Fix auth token refresh')).toBeTruthy()

    const noteInput = screen.getByLabelText('Optional note')
    fireEvent.change(noteInput, { target: { value: 'Please review' } })

    const searchInput = screen.getByLabelText('Search forward targets')
    fireEvent.change(searchInput, { target: { value: 'scout' } })

    expect(screen.getByText('Release Scout')).toBeTruthy()
    expect(screen.queryByText('Platform Squad')).toBeNull()
    expect(screen.queryByText('Riya Patel')).toBeNull()

    await act(async () => {
      fireEvent.click(screen.getByText('Release Scout'))
    })

    await waitFor(() => {
      expect(onDispatch).toHaveBeenCalledWith(
        SAMPLE_TARGETS[0],
        {
          text: 'Check the regression test output before merging.',
          senderName: 'Riya Patel',
          sourceLabel: 'Riya Patel'
        },
        'Please review'
      )
    })
    expect(toastMocks.success).toHaveBeenCalledWith('Forwarded to Release Scout')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe('Forwarded message parsing and unified card rendering', () => {
  it('parses both structured forward metadata and legacy Forwarded from plain text', () => {
    const legacy = parseForwardedMessage(
      [
        'Forwarded from kordi (C UFishAI):',
        "I'm **kordi** — releases on `Kordi-AI/Kordi`.",
        '',
        '### Active / Waiting',
        '- **Avatar white background:** waiting on `nextknotport`'
      ].join('\n')
    )
    expect(legacy).toEqual({
      senderName: 'kordi',
      sourceLabel: 'C UFishAI',
      senderKind: null,
      avatar: null,
      note: null,
      body: [
        "I'm **kordi** — releases on `Kordi-AI/Kordi`.",
        '',
        '### Active / Waiting',
        '- **Avatar white background:** waiting on `nextknotport`'
      ].join('\n')
    })

    const metadata = buildForwardedMessageMetadata({
      text: '### Release status\n- **Beta 14:** shipped via `kordi`',
      senderName: 'kordi',
      sourceLabel: 'C UFishAI',
      senderKind: 'bot',
      senderAvatar: { kind: 'bot', id: 'bot-kordi', seed: 'seed-kordi' },
      note: 'FYI @Shu'
    })
    const structured = parseForwardedMessage(
      'FYI @Shu\n\nForwarded from kordi (C UFishAI):\n### Release status\n- **Beta 14:** shipped via `kordi`',
      metadata
    )
    expect(structured).toEqual({
      senderName: 'kordi',
      sourceLabel: 'C UFishAI',
      senderKind: 'bot',
      avatar: { kind: 'bot', id: 'bot-kordi', seed: 'seed-kordi' },
      note: 'FYI @Shu',
      body: '### Release status\n- **Beta 14:** shipped via `kordi`'
    })
  })

  it('renders forwarded messages with highlighted header, real source avatar, and unified Markdown HTML instead of raw syntax', () => {
    const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
    const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
    const KORDI_BOT_ID = BotIdSchema.parse('bot_kordi_remote')
    const syncedKordi: GroupBotMemberView = {
      kind: 'bot',
      botId: KORDI_BOT_ID,
      ownerAccountId: ME,
      invitedByAccountId: ME,
      displayName: 'kordi',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'kordi-face-seed',
        rendererVersion: 'gaze-3d-v1',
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
    const forwardedMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440555'),
      serverId: null,
      conversationId: CONV_ID,
      serverSeq: 12,
      senderId: ME,
      senderKind: 'person',
      senderBotId: null,
      kind: 'text',
      body: [
        'Forwarded from kordi (C UFishAI):',
        "I'm **kordi** — releases on `Kordi-AI/Kordi`.",
        '',
        '### Active / Waiting',
        '- **Avatar white background:** waiting on `nextknotport`'
      ].join('\n'),
      createdAt: '2026-12-08T22:07:00Z',
      state: 'read',
      failureReason: null
    }

    const { container } = render(
      <TooltipProvider>
        <ContactChatMessageRow
          message={forwardedMsg}
          isOwn
          showHeader
          person={{ name: 'C UFishAI', face: { kind: 'generated', seed: 'ufish' } }}
          forwardAvatarDirectory={{ groupBots: [syncedKordi] }}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
        />
      </TooltipProvider>
    )

    const card = container.querySelector<HTMLElement>('[data-forwarded-message-card]')
    expect(card).not.toBeNull()
    // Telegram-style: keeps normal message bubble shape/surface with NO outer blue border box.
    expect(card?.className).toContain('rounded-[18px]')
    expect(card?.className).toContain('bg-chat-user-surface')
    expect(card?.className).toContain('px-3.5')
    expect(card?.className).toContain('py-2')
    expect(card?.className).not.toContain('border-callout-note')
    expect(card?.className).not.toContain('border-l-2')

    const header = container.querySelector<HTMLElement>('[data-forwarded-message-header]')
    expect(header?.className).toContain('text-chat-mention-ink')
    expect(header?.className).toContain('text-xs')
    expect(header?.className).not.toContain('bg-callout-note')
    expect(header?.className).not.toContain('border-b')
    expect(header?.textContent).toContain('Forwarded from')
    expect(header?.querySelector('[data-forwarded-sender-name]')?.textContent).toBe('kordi')
    expect(header?.querySelector('[data-forwarded-source-label]')?.textContent).toBe('C UFishAI')

    // Real Gaze 3D bot avatar rendered at 14px (size-3.5) via data:image/svg+xml.
    const avatarWrap = header?.querySelector<HTMLElement>('[data-forwarded-source-avatar="bot"]')
    expect(avatarWrap).not.toBeNull()
    expect((avatarWrap?.firstElementChild as HTMLElement | null)?.className).toContain('size-3.5')
    const avatarImg = avatarWrap?.querySelector<HTMLImageElement>('img')
    expect(avatarImg?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)

    // Forwarded body is rendered via unified Markdown (HTML elements, NOT raw ### / ** / backticks).
    const body = container.querySelector<HTMLElement>('[data-forwarded-message-body]')
    expect(body).not.toBeNull()
    expect(body?.className).toContain('select-text')
    expect(body?.querySelector('h3')?.textContent).toBe('Active / Waiting')
    expect(body?.querySelector('ul li')).not.toBeNull()
    const strongTexts = [...(body?.querySelectorAll('strong') ?? [])].map((el) => el.textContent)
    expect(strongTexts).toContain('kordi')
    expect(strongTexts).toContain('Avatar white background:')
    const codeTexts = [...(body?.querySelectorAll('code') ?? [])].map((el) => el.textContent)
    expect(codeTexts).toContain('Kordi-AI/Kordi')
    expect(codeTexts).toContain('nextknotport')
    expect(body?.textContent).not.toContain('###')
    expect(body?.textContent).not.toContain('**')
  })
})
