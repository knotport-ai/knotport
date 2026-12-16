// @vitest-environment happy-dom
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  ConversationIdSchema,
  type DirectConversationView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { usePrivateCopilotClientStore } from './private-copilot-client-store'

const ME_ID = AccountIdSchema.parse('acct_dm_owner')
const PEER_ID = AccountIdSchema.parse('acct_dm_peer')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334488')

const mockState = vi.hoisted(() => {
  const emptyList: never[] = []
  const conversation = {
    id: '0193a600-1122-7000-8abc-001122334488',
    peerAccountId: 'acct_dm_peer',
    peerActive: true,
    latestSequence: 1,
    deliveredSequence: 1,
    readSequence: 1,
    peerDeliveredSequence: 1,
    peerReadSequence: 1,
    readOutboxSequence: 1,
    unreadCount: 0,
    lastMessage: null,
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
  const directChat = {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: branded test fixture matching DirectConversationView
    conversation: conversation as DirectConversationView,
    messages: emptyList,
    reachable: true,
    registeredLocalBotIds: emptyList,
    botDirectoryOff: false,
    botDirectoryBlock: null,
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
  const peopleResult = {
    snapshot: {
      kind: 'ready' as const,
      accountId: 'acct_dm_owner',
      contacts: [
        {
          id: 'acct_dm_peer',
          name: 'Riya Patel',
          handle: '@riya',
          face: { kind: 'generated' as const, seed: 'seed-riya' },
          presence: { kind: 'online' as const },
          agentsAllowed: true
        }
      ],
      incoming: emptyList,
      outgoing: emptyList
    }
  }
  let privateModeEnabled = false
  const listeners = new Set<() => void>()
  return {
    getPrivateModeEnabled: () => privateModeEnabled,
    setPrivateModeEnabled: (next: boolean) => {
      privateModeEnabled = next
      for (const listener of listeners) {
        listener()
      }
    },
    subscribePrivateMode: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emptyList,
    directChat,
    peopleResult
  }
})

vi.mock('@/lib/bot-catalog', () => ({ useBots: () => mockState.emptyList }))
vi.mock('../../people/use-people', () => ({
  usePeople: () => mockState.peopleResult
}))
vi.mock('../../people/use-direct-chat', () => ({
  useDirectChat: () => mockState.directChat
}))
vi.mock('../../people/private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => {
    const enabled = useSyncExternalStore(
      mockState.subscribePrivateMode,
      mockState.getPrivateModeEnabled
    )
    return {
      enabled,
      peerPrivateActive: false,
      switchToPrivate: vi.fn(),
      headerProps: {
        enabled,
        loading: false,
        verified: false,
        onToggle: vi.fn(),
        onOpenSafetyNumber: vi.fn()
      },
      paneProps: {
        messages: mockState.emptyList,
        loading: false,
        error: null,
        safetyKeyChanged: false,
        peerOnline: true,
        onSend: vi.fn(),
        onDismissKeyChanged: vi.fn(),
        onOpenSafetyNumber: vi.fn()
      }
    }
  }
}))
vi.mock('../../people/private-mode/PrivateModeChatPane', () => ({
  PrivateModeChatPane: ({ floatingHeader }: { floatingHeader: React.ReactNode }) => (
    <div data-mock-private-mode-pane="">{floatingHeader}</div>
  )
}))
vi.mock('../../people/private-mode/PrivateModeHeaderControl', () => ({
  PrivateModeHeaderControl: () => <div data-mock-private-mode-control="" />
}))

import ContactChatPage from '../../people/ContactChatPage'

describe('ContactChatPage Your Copilot Private Mode guard', () => {
  afterEach(() => {
    cleanup()
    mockState.setPrivateModeEnabled(false)
    usePrivateCopilotClientStore.setState({ snapshot: { status: 'off' }, hydrated: false })
  })

  it('shows Your Copilot toggle and floating popup in normal 1:1 DM and hides both in Private Mode', () => {
    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: PEER_ID }
      })
      usePrivateCopilotClientStore.setState({
        hydrated: true,
        snapshot: {
          status: 'ready',
          accountId: ME_ID,
          revision: 1,
          conversations: {
            [CONV_ID]: {
              accountId: ME_ID,
              conversationId: CONV_ID,
              config: {
                conversationId: CONV_ID,
                enabled: true,
                paused: false,
                preferredBotId: null,
                enabledAtSequence: 1,
                enabledAtMs: 1_000,
                updatedAtMs: 1_000
              },
              suggestions: [],
              tasks: [],
              notifications: [],
              activeEvaluations: 0,
              limitState: 'ok',
              dailyEvaluationCount: 0,
              dailyEvaluationLimit: 300
            }
          }
        }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    // Normal 1:1 DM: header toggle visible and opens floating popup
    const toggle = container.querySelector('[data-private-copilot-toggle]')
    expect(toggle).not.toBeNull()
    fireEvent.click(toggle!)
    expect(container.querySelector('[data-private-copilot-tray]')).not.toBeNull()

    // Switch into Private Mode: BOTH header toggle and floating popup must hide cleanly
    act(() => {
      mockState.setPrivateModeEnabled(true)
    })
    expect(container.querySelector('[data-mock-private-mode-pane]')).not.toBeNull()
    expect(container.querySelector('[data-private-copilot-toggle]')).toBeNull()
    expect(container.querySelector('[data-private-copilot-tray]')).toBeNull()
  })
})
