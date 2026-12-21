// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  ServerMessageIdSchema,
  type EndedAgentRunView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { UnifiedGroupChatView } from './UnifiedGroupChat'
import { BOT_OPEN, CONV_ID, GROUP, LIN, SHU } from './unified-group-mention-fixtures'
import { ContactChatTranscriptMessages } from '../people/ContactChatBotStatus'
import type { ContactView } from '../people/people-view-model'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'

const endedRuns: EndedAgentRunView[] = []
vi.mock('../people/use-chat-agent-runs', () => ({ useChatEndedAgentRuns: () => endedRuns }))
afterEach(() => {
  cleanup()
  endedRuns.length = 0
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
  endedRuns.push({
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
