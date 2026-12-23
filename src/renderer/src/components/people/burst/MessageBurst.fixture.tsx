// Short messages sent in a row in a 1:1 chat: one burst folded into a bubble, and live sending. A
// `fixture-burst-send` window event adds a message, which the motion spec uses. Everyone and every
// message here is synthetic.
import { useEffect, useMemo, useRef, useState } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { FIXTURE_NOW, fixtureContacts } from '../../../component-fixtures/fixture-people'
import type { ConversationDelegationsState } from '../../conversations/use-conversation-delegations'
import { ContactChatTranscriptScroll } from '../ContactChatTranscriptScroll'

const ME = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const PEER = fixtureContacts(1)[0]!
const CONVERSATION_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-0011223344aa')
const noop = (): void => {}

function message(sequence: number, mine: boolean, body: string, at: number): MessageView {
  const hex = sequence.toString(16).padStart(3, '0')
  return {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-446655440${hex}`),
    serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdde${hex}`),
    conversationId: CONVERSATION_ID,
    serverSeq: sequence,
    senderId: mine ? ME : PEER.id,
    senderKind: 'person',
    kind: 'text',
    body,
    createdAt: new Date(at).toISOString(),
    state: mine ? 'read' : 'delivered',
    failureReason: null
  }
}

const HISTORY = Array.from({ length: 14 }, (_, index) =>
  message(
    index + 1,
    index % 2 === 1,
    `Note ${index + 1} about the release, long enough to read as a message of its own and not a part.`,
    FIXTURE_NOW - (40 - index) * 60_000
  )
)
const RECEIVED = ['morning', 'quick one', 'is the build green', 'on main'].map((body, index) =>
  message(20 + index, false, body, FIXTURE_NOW - 600_000 + index * 4_000)
)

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

function BurstChat(): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const [messages, setMessages] = useState<MessageView[]>([...HISTORY, ...RECEIVED])
  const [hidden, setHidden] = useState<readonly string[]>([])
  useEffect(() => {
    const onSend = (event: Event): void => {
      if (!(event instanceof CustomEvent)) {
        return
      }
      const { body, mine } = event.detail
      setMessages((before) => [...before, message(100 + before.length, mine, body, Date.now())])
    }
    // Takes the messages with these texts out, and puts every other one back in its place.
    const onHide = (event: Event): void => {
      if (event instanceof CustomEvent) {
        setHidden(event.detail)
      }
    }
    window.addEventListener('fixture-burst-send', onSend)
    window.addEventListener('fixture-burst-hide', onHide)
    return () => {
      window.removeEventListener('fixture-burst-send', onSend)
      window.removeEventListener('fixture-burst-hide', onHide)
    }
  }, [])
  const visible = useMemo(
    () => messages.filter((entry) => !hidden.includes(entry.body)),
    [hidden, messages]
  )
  return (
    <TooltipProvider>
      <div className="native-chat-appearance relative flex h-[560px] flex-col bg-chat-pane text-chat-foreground">
        <ContactChatTranscriptScroll
          scrollRef={scrollRef}
          stickToBottomRef={stickToBottomRef}
          hasMore={false}
          loadingEarlier={false}
          messages={visible}
          activeRuns={[]}
          conversation={null}
          ownBots={[]}
          accountId={ME}
          person={PEER}
          delegations={DELEGATIONS}
          mentionHints={[]}
          onLoadEarlier={noop}
          onRetry={noop}
          onDiscard={noop}
          onReply={noop}
        />
      </div>
    </TooltipProvider>
  )
}

export const messageBurst = defineFixture({ width: 760, render: () => <BurstChat /> })
