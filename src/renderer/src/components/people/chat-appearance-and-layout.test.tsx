// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type DirectConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import ContactChatPage from './ContactChatPage'
import type { ContactView } from './people-view-model'

const ME_ID = AccountIdSchema.parse('acct_self')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_kordi')

const CONTACT: ContactView = {
  id: AccountIdSchema.parse('acct_shu'),
  name: 'Sam York',
  handle: '@samyork',
  face: { kind: 'generated', seed: 'seed-shu' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const DIRECT_CONVERSATION: DirectConversationView = {
  id: CONV_ID,
  peerAccountId: CONTACT.id,
  peerActive: true,
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: ME_ID,
      invitedByAccountId: ME_ID,
      displayName: 'kordi',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'kordi-seed',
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
      joinedAt: '2026-12-08T18:00:00.000Z',
      leftAt: null
    }
  ],
  latestSequence: 3,
  deliveredSequence: 3,
  readSequence: 3,
  peerDeliveredSequence: 3,
  peerReadSequence: 3,
  readOutboxSequence: 3,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:06:00.000Z'
}

const MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0201'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0202'),
    conversationId: CONV_ID,
    serverSeq: 1,
    senderId: ME_ID,
    senderKind: 'bot',
    senderBotId: BOT_ID,
    kind: 'text',
    body: '- **1:1 Private Mode**: Server and client implementation is done, awaiting review.',
    createdAt: '2026-12-08T18:05:00.000Z',
    state: 'sent',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0203'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0204'),
    conversationId: CONV_ID,
    serverSeq: 2,
    senderId: CONTACT.id,
    senderKind: 'person',
    kind: 'text',
    body: 'Thanks for the update!',
    createdAt: '2026-12-08T18:05:30.000Z',
    state: 'sent',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0205'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0206'),
    conversationId: CONV_ID,
    serverSeq: 3,
    senderId: ME_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Looks great!',
    createdAt: '2026-12-08T18:06:00.000Z',
    state: 'delivered',
    failureReason: null
  }
]

const EMPTY_ARRAY: never[] = []
const DIRECT_CHAT_MOCK = {
  conversation: DIRECT_CONVERSATION,
  messages: MESSAGES,
  reachable: true,
  loadingInitial: false,
  loadingEarlier: false,
  hasMore: false,
  error: null,
  send: vi.fn(async () => true),
  inviteOwnBot: vi.fn(async () => true),
  retry: vi.fn(),
  discard: vi.fn(),
  loadEarlier: vi.fn()
}
const PEOPLE_MOCK = {
  snapshot: {
    kind: 'ready' as const,
    accountId: ME_ID,
    contacts: [CONTACT],
    incoming: EMPTY_ARRAY,
    outgoing: EMPTY_ARRAY,
    blocked: EMPTY_ARRAY,
    selfProfile: null
  }
}

vi.mock('./use-people', () => ({
  usePeople: () => PEOPLE_MOCK
}))

vi.mock('./use-direct-chat', () => ({
  useDirectChat: () => DIRECT_CHAT_MOCK
}))

vi.mock('./use-chat-agent-runs', () => ({
  useChatAgentRuns: () => EMPTY_ARRAY,
  useChatEndedAgentRuns: () => EMPTY_ARRAY
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => EMPTY_ARRAY
}))

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
})

it('tabs from Attach through Mention to dictation without a Create group shortcut', async () => {
  const user = userEvent.setup()
  useAppStore.getState().openContactChat({ accountId: ME_ID, personId: CONTACT.id })
  render(
    <TooltipProvider>
      <ContactChatPage />
    </TooltipProvider>
  )

  expect(screen.queryByRole('button', { name: /Create group/i, hidden: true })).toBeNull()
  const attach = screen.getByRole('button', { name: 'Attach file' })
  const mention = screen.getByRole('button', { name: 'Mention' })
  attach.focus()
  await user.tab()
  expect(document.activeElement).toBe(mention)
  await user.tab()
  const holiday = screen.getByRole('button', { name: /holiday decorations/ })
  expect(document.activeElement).toBe(holiday)
  await user.tab()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start dictation' }))
  await user.tab({ shift: true })
  expect(document.activeElement).toBe(holiday)
  await user.tab({ shift: true })
  expect(document.activeElement).toBe(mention)
})

describe('People 1:1 DM chat appearance menu and narrow-pane bubble layout', () => {
  it('mounts the visible Chat settings menu, updates Width and Text size, and keeps hover actions out of flow', async () => {
    const previousSettings = useAppStore.getState().settings
    const previousUpdateSettings = useAppStore.getState().updateSettings
    try {
      act(() => {
        useAppStore.setState({
          activeView: 'contact-chat',
          activeContactChat: { accountId: ME_ID, personId: CONTACT.id },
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

      const { container } = render(
        <TooltipProvider>
          <ContactChatPage />
        </TooltipProvider>
      )

      const chatRoot = container.querySelector<HTMLElement>('[data-native-chat-root="true"]')
      expect(chatRoot).not.toBeNull()
      expect(chatRoot?.style.getPropertyValue('--chat-content-max-width')).toBe('46rem')
      expect(chatRoot?.style.getPropertyValue('--chat-font-size')).toBe('13px')

      const transcriptCol = container.querySelector<HTMLElement>('[data-contact-transcript-column]')
      const composerCol = container.querySelector<HTMLElement>('[data-contact-composer-column]')
      expect(transcriptCol?.className).toContain('max-w-(--chat-content-max-width)')
      expect(composerCol?.className).toContain('max-w-(--chat-content-max-width)')
      expect(transcriptCol?.className).not.toContain('max-w-[800px]')
      expect(composerCol?.className).not.toContain('max-w-[800px]')

      // Gear button uses visible ghost variant (never hidden pane-title-split-trigger).
      const settingsBtn = screen.getByRole('button', { name: 'Chat settings' })
      expect(settingsBtn.className).not.toContain('pane-title-split-trigger')

      // Switch Width: Comfortable -> Wide -> Full -> Comfortable, plus Increase + Reset font size.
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
      fireEvent.click(await screen.findByRole('menuitem', { name: /Reset/i }))
      await waitFor(() => {
        expect(chatRoot?.style.getPropertyValue('--chat-font-size')).toBe('13px')
      })

      // Narrow-pane layout: hover action bars are positioned out-of-flow (never reserving inline
      // horizontal gutter beside the bubble), Bot Markdown replies fill the column minus avatar
      // gutter without a 78% cap, and human bubbles use generous max-w-[88%].
      const hoverBars = container.querySelectorAll<HTMLElement>('[data-message-hover-actions]')
      expect(hoverBars).toHaveLength(3)
      for (const bar of hoverBars) {
        expect(bar.className).toContain('absolute')
        expect(bar.className).not.toContain('shrink-0')
      }

      const botRow = container.querySelector<HTMLElement>(
        '[data-native-chat-message-author="agent"]'
      )
      expect(botRow?.querySelector('[data-message-bubble-wrapper]')?.className).toContain(
        'max-w-full'
      )
      expect(botRow?.innerHTML).not.toContain('max-w-[78%]')

      const peerRow = container.querySelector<HTMLElement>(
        '[data-native-chat-message-author="peer"]'
      )
      expect(peerRow?.querySelector('[data-message-bubble-wrapper]')?.className).toContain(
        'max-w-[88%]'
      )

      const ownRow = container.querySelector<HTMLElement>(
        '[data-native-chat-message-author="user"]'
      )
      expect(ownRow?.querySelector('[data-message-bubble-wrapper]')?.className).toContain(
        'max-w-[88%]'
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
})
