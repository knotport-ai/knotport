// Presentational fixture for the polished People 1:1 DM chat (light & dark): lightweight header,
// centered reading column, Today date divider, clustered incoming bubbles, outgoing filled bubbles
// with their time and receipt, and refined composer with +/@ affordances.
import { ArrowUp, AtSign, Bot, Plus, Users } from 'lucide-react'
import { Fragment } from 'react'
import { Button } from '@/components/ui/button'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW, fixtureContacts } from '../../component-fixtures/fixture-people'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { NativeChatComposerPrimaryButton } from '../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import {
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../native-chat/composer/editor/NativeChatComposerCard'
import { chatCalendarDayKey, ChatDateDivider } from './chat-date-divider'
import { ContactChatMessageRow } from './ContactChatMessageRow'
import { continuesMessageGroup } from '@/lib/list-interaction/chat-transcript-window/message-grouping'
import { ContactChatEmptyState } from './ContactChatEmptyState'
import { OnlinePresenceDot, PersonAvatar } from './PersonAvatar'

const ME = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const PEER = fixtureContacts(1)[0]!
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')

const SEEDED_MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440001'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde001'),
    conversationId: CONV_ID,
    serverSeq: 1,
    senderId: PEER.id,
    body: 'Hey! Just finished reviewing the unified group wire contract.',
    createdAt: new Date(FIXTURE_NOW - 12 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440002'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde002'),
    conversationId: CONV_ID,
    serverSeq: 2,
    senderId: PEER.id,
    body: 'The explicit bot_members array on both direct and group conversations keeps everything super clean.',
    createdAt: new Date(FIXTURE_NOW - 11 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440003'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde003'),
    conversationId: CONV_ID,
    serverSeq: 3,
    senderId: ME,
    body: 'Awesome — I wired up the v2 SQLite migration and one-time legacy bot_groups import too.',
    createdAt: new Date(FIXTURE_NOW - 6 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440004'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde004'),
    conversationId: CONV_ID,
    serverSeq: 4,
    senderId: ME,
    body: 'Want to spin up a group with Remember anything to run through the release checklist?',
    createdAt: new Date(FIXTURE_NOW - 5 * 60_000).toISOString(),
    state: 'delivered',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440005'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde005'),
    conversationId: CONV_ID,
    serverSeq: 5,
    senderId: PEER.id,
    body: 'Sounds great — click the group icon up top and let’s go!',
    createdAt: new Date(FIXTURE_NOW - 1 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  }
]

const GROUP_WINDOW_MS = 3 * 60_000
const noop = (): void => {}

function PolishedDirectChatFixture(): React.JSX.Element {
  return (
    <div className="flex h-[680px] flex-col bg-chat-canvas text-chat-foreground">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border/50 px-4 py-2">
        <PersonAvatar face={PEER.face} name={PEER.name} className="size-7 text-xs" />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-semibold leading-tight text-chat-foreground-strong">
              {PEER.name}
            </span>
            <OnlinePresenceDot online />
          </div>
          <div className="text-xs text-muted-foreground">Online</div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Mention a bot">
            <Bot className="size-4" />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Create group">
            <Users className="size-4" />
          </Button>
        </div>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[800px] px-5 py-5">
          {SEEDED_MESSAGES.map((message, index) => {
            const prev = index > 0 ? SEEDED_MESSAGES[index - 1] : null
            const prevDay = prev ? chatCalendarDayKey(prev.createdAt) : ''
            const currDay = chatCalendarDayKey(message.createdAt)
            const showDateDivider = currDay !== '' && currDay !== prevDay
            const sameSender = prev?.senderId === message.senderId
            const prevMs = prev ? Date.parse(prev.createdAt) : Number.NaN
            const currMs = Date.parse(message.createdAt)
            const closeInTime =
              Number.isFinite(prevMs) &&
              Number.isFinite(currMs) &&
              currMs - prevMs < GROUP_WINDOW_MS
            const showHeader = showDateDivider || !sameSender || !closeInTime
            return (
              <Fragment key={message.clientId}>
                {showDateDivider ? (
                  <ChatDateDivider iso={message.createdAt} nowMs={FIXTURE_NOW} />
                ) : null}
                <ContactChatMessageRow
                  message={message}
                  isOwn={message.senderId === ME}
                  showHeader={showHeader}
                  continuesGroup={continuesMessageGroup(
                    message,
                    SEEDED_MESSAGES[index + 1],
                    () => false
                  )}
                  person={PEER}
                  onRetry={noop}
                  onDiscard={noop}
                  onReply={noop}
                />
              </Fragment>
            )
          })}
        </div>
      </div>

      <NativeChatComposerColumn>
        <div className="mx-auto w-full max-w-[800px]">
          <NativeChatComposerCard>
            <div className="min-h-11 px-2.5 py-1.5 text-sm text-muted-foreground">
              Message {PEER.name}
            </div>
            <div className="flex items-center justify-between gap-2 px-1 pt-1">
              <div className="flex items-center gap-0.5">
                <Button type="button" variant="ghost" size="icon-xs" aria-label="Add">
                  <Plus className="size-4 text-muted-foreground" />
                </Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label="Mention">
                  <AtSign className="size-3.5 text-muted-foreground" />
                </Button>
              </div>
              <NativeChatComposerPrimaryButton aria-label="Send message" disabled>
                <ArrowUp className="size-4" />
              </NativeChatComposerPrimaryButton>
            </div>
          </NativeChatComposerCard>
        </div>
      </NativeChatComposerColumn>
    </div>
  )
}

export const directChat = defineFixture({
  width: 920,
  render: () => <PolishedDirectChatFixture />
})

const EMPTY_PEER = {
  ...PEER,
  handle: '@adamoss',
  connectedAt: FIXTURE_NOW - 45 * 24 * 60 * 60_000,
  description: 'Distributed systems & agent tooling. Usually pairing on multi-agent orchestration.'
}

function PolishedEmptyDirectChatFixture(): React.JSX.Element {
  return (
    <div className="flex h-[560px] flex-col bg-chat-canvas text-chat-foreground">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border/50 px-4 py-2">
        <PersonAvatar face={EMPTY_PEER.face} name={EMPTY_PEER.name} className="size-7 text-xs" />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-semibold leading-tight text-chat-foreground-strong">
              {EMPTY_PEER.name}
            </span>
            <OnlinePresenceDot online />
          </div>
          <div className="text-xs text-muted-foreground">Online</div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Mention a bot">
            <Bot className="size-4" />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Create group">
            <Users className="size-4" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <ContactChatEmptyState person={EMPTY_PEER} />
      </div>

      <NativeChatComposerColumn>
        <div className="mx-auto w-full max-w-[800px]">
          <NativeChatComposerCard>
            <div className="min-h-11 px-2.5 py-1.5 text-sm text-muted-foreground">
              Message {EMPTY_PEER.name}
            </div>
            <div className="flex items-center justify-between gap-2 px-1 pt-1">
              <div className="flex items-center gap-0.5">
                <Button type="button" variant="ghost" size="icon-xs" aria-label="Add">
                  <Plus className="size-4 text-muted-foreground" />
                </Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label="Mention">
                  <AtSign className="size-3.5 text-muted-foreground" />
                </Button>
              </div>
              <NativeChatComposerPrimaryButton aria-label="Send message" disabled>
                <ArrowUp className="size-4" />
              </NativeChatComposerPrimaryButton>
            </div>
          </NativeChatComposerCard>
        </div>
      </NativeChatComposerColumn>
    </div>
  )
}

export const emptyDirectChat = defineFixture({
  width: 920,
  render: () => <PolishedEmptyDirectChatFixture />
})
