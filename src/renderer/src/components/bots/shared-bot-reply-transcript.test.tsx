// @vitest-environment happy-dom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  ServerMessageIdSchema,
  type EndedAgentRunView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { UnifiedGroupChatView } from './UnifiedGroupChat'
import {
  BOT_MUTED,
  BOT_OPEN,
  BOT_OWNER_ONLY,
  CONV_ID,
  GROUP,
  LIN,
  SHU
} from './unified-group-mention-fixtures'
import { ContactChatTranscriptMessages } from '../people/ContactChatTranscriptMessages'
import type { ContactView } from '../people/people-view-model'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'

// Like the chat store, each change publishes a new list and notifies subscribed rows.
let endedRuns: readonly EndedAgentRunView[] = []
const endedRunListeners = new Set<() => void>()
function setEndedRuns(...runs: EndedAgentRunView[]): void {
  endedRuns = runs
  endedRunListeners.forEach((listener) => listener())
}
function subscribeEndedRuns(listener: () => void): () => void {
  endedRunListeners.add(listener)
  return () => endedRunListeners.delete(listener)
}
vi.mock('../people/use-chat-agent-runs', () => ({
  useChatEndedAgentRuns: () => useSyncExternalStore(subscribeEndedRuns, () => endedRuns)
}))
afterEach(() => {
  cleanup()
  setEndedRuns()
})

const peer: ContactView = {
  id: SHU,
  name: 'Shu',
  handle: 'shu',
  face: { kind: 'generated', seed: SHU },
  presence: { kind: 'unknown' },
  agentsAllowed: true
}

function DirectTranscript({ messages }: { messages: MessageView[] }) {
  const delegations = useConversationDelegations(null)
  return (
    <ContactChatTranscriptMessages
      messages={messages}
      activeRuns={[]}
      accountId={LIN}
      conversation={null}
      person={peer}
      ownBots={[]}
      delegations={delegations}
      mentionHints={[]}
      onReply={vi.fn()}
      onRetry={vi.fn()}
      onDiscard={vi.fn()}
    />
  )
}

it.each(['direct', 'group'] as const)(
  'renders a shared %s Bot reply from live or reloaded history',
  (kind) => {
    const reply: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0181'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0182'),
      conversationId: CONV_ID,
      serverSeq: 3,
      senderId: SHU,
      senderKind: 'bot',
      senderBotId: BOT_OPEN,
      kind: 'bot_reply',
      body: 'Invited bot to help with the review.',
      metadata: { event: 'bot_invited' },
      createdAt: '2026-12-08T18:01:00.000Z',
      state: 'sent',
      failureReason: null
    }
    const transcript = (messages: MessageView[]) => (
      <TooltipProvider>
        {kind === 'group' ? (
          <UnifiedGroupChatView
            group={GROUP}
            accountId={LIN}
            messages={messages}
            localBots={[]}
            onManageMembers={vi.fn()}
            onSend={vi.fn()}
            onRetry={vi.fn()}
            onDiscard={vi.fn()}
          />
        ) : (
          <DirectTranscript messages={messages} />
        )}
      </TooltipProvider>
    )

    const live = render(transcript([]))
    live.rerender(transcript([reply]))
    expect(
      live.container.querySelector('[data-native-chat-message-author="agent"]')?.textContent
    ).toContain(reply.body)
    live.unmount()

    const reloaded = render(transcript([reply]))
    expect(
      reloaded.container.querySelector('[data-native-chat-message-author="agent"]')?.textContent
    ).toContain(reply.body)
    expect(screen.queryByText(/Local only/)).toBeNull()
  }
)

it('shows unconfirmed delivery with a retry instruction on the original mention', () => {
  const trigger: MessageView = {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0183'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0184'),
    conversationId: CONV_ID,
    serverSeq: 1,
    senderId: LIN,
    senderKind: 'person',
    kind: 'text',
    body: '@Remember anything say hello',
    mentions: [{ kind: 'bot', botId: BOT_OPEN }],
    createdAt: '2026-12-08T18:01:00.000Z',
    state: 'sent',
    failureReason: null
  }
  setEndedRuns({
    runId: '0193a601-2200-7000-9001-aabbccdd0185',
    botId: BOT_OPEN,
    outcome: 'failed',
    replyMessageId: null,
    triggerMessageId: trigger.serverId,
    replyPublishFailed: true
  })
  render(
    <TooltipProvider>
      <DirectTranscript messages={[trigger]} />
    </TooltipProvider>
  )
  expect(screen.getByText(/send the mention again to retry/)).toBeTruthy()
  expect(screen.queryByText(/Local only/)).toBeNull()
})

const mention: MessageView = {
  clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0186'),
  serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0187'),
  conversationId: CONV_ID,
  serverSeq: 1,
  senderId: LIN,
  senderKind: 'person',
  kind: 'text',
  body: '@Remember anything say hello',
  mentions: [{ kind: 'bot', botId: BOT_OPEN, label: 'Remember anything' }],
  createdAt: '2026-12-08T18:01:00.000Z',
  state: 'sent',
  failureReason: null
}
const failedRun: EndedAgentRunView = {
  runId: '0193a601-2200-7000-9001-aabbccdd0188',
  botId: BOT_OPEN,
  outcome: 'failed',
  replyMessageId: null,
  triggerMessageId: mention.serverId
}
const directTranscript = (messages: MessageView[]) => (
  <TooltipProvider>
    <DirectTranscript messages={messages} />
  </TooltipProvider>
)

it.each([
  { side: 'own', senderId: LIN, author: 'me', alignClass: 'text-right' },
  { side: 'peer', senderId: SHU, author: 'peer', alignClass: 'text-left' }
])(
  'shows a failed run under the $side mention until a reply arrives',
  ({ senderId, author, alignClass }) => {
    const trigger: MessageView = { ...mention, senderId }
    setEndedRuns(failedRun)
    const view = render(directTranscript([trigger]))
    const row = view.container.querySelector<HTMLElement>(`[data-message-author="${author}"]`)!
    const status = within(row).getByRole('status')
    expect(status.textContent).toBe("Remember anything couldn't reply. Mention it again to retry.")
    expect(status.classList.contains(alignClass)).toBe(true)
    const bubble = row.querySelector('[data-message-bubble-wrapper]')!
    expect(bubble.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const reply: MessageView = {
      ...mention,
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0189'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd018a'),
      serverSeq: 2,
      senderId: SHU,
      senderKind: 'bot',
      senderBotId: BOT_OPEN,
      kind: 'bot_reply',
      body: 'Hello there.',
      mentions: []
    }
    act(() => setEndedRuns({ ...failedRun, outcome: 'completed', replyMessageId: reply.serverId }))
    view.rerender(directTranscript([trigger, reply]))
    expect(screen.getByText('Hello there.')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  }
)

it('shows unconfirmed delivery to the recipient of the mention as well', () => {
  setEndedRuns({ ...failedRun, replyPublishFailed: true })
  render(directTranscript([{ ...mention, senderId: SHU }]))
  expect(screen.getByRole('status').textContent).toMatch(/send the mention again to retry/)
})

it('falls back to a generic name when the mention has no label', () => {
  setEndedRuns(failedRun)
  render(directTranscript([{ ...mention, mentions: [{ kind: 'bot', botId: BOT_OPEN }] }]))
  expect(screen.getByRole('status').textContent).toBe(
    "Bot couldn't reply. Mention it again to retry."
  )
})

it('names only the mentioned bots that failed', () => {
  setEndedRuns(failedRun, {
    ...failedRun,
    runId: '0193a601-2200-7000-9001-aabbccdd018b',
    botId: BOT_MUTED
  })
  const answered = { kind: 'bot', botId: BOT_OWNER_ONLY, label: 'Planner' } as const
  render(directTranscript([{ ...mention, mentions: [answered, ...mention.mentions!] }]))
  expect(screen.getByRole('status').textContent).toBe(
    "Remember anything couldn't reply. Mention it again to retry."
  )
})

it.each(['quiet', 'canceled', 'completed'] as const)('shows no status for a %s run', (outcome) => {
  setEndedRuns({ ...failedRun, outcome })
  render(directTranscript([mention]))
  expect(screen.queryByRole('status')).toBeNull()
})
