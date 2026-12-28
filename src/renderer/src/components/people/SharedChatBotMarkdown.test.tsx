// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { VirtualItem } from '@tanstack/react-virtual'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buildConversationTranscriptSlots } from '@/lib/list-interaction/chat-transcript-window'
import { ClientMessageIdSchema, type MessageView } from '../../../../shared/conversations/chat-view'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { UnifiedGroupVirtualizedList } from '../bots/UnifiedGroupVirtualizedList'
import { isGroupSystemOrEventMessage } from '../bots/use-unified-group-transcript-virtualization'
import { clearKpUiImages, requestKpUiImage } from '../native-chat/kp-ui/kp-ui-image-cache'
import {
  NativeChatBotKickoffContext,
  type NativeChatBotKickoffView
} from '../native-chat/native-chat-bot-kickoff-view'
import { ContactChatVirtualizedList } from './ContactChatVirtualizedList'
import {
  BENCH_BOT_ID,
  BENCH_ME_ID,
  buildBenchDataset
} from './conversation-transcript-memory-bench-data'
import { PrivateModeTimeline } from './private-mode/PrivateModeTimeline'
import type { PrivateChatMessage } from './private-mode/private-mode-types'

const STOPS = Array.from({ length: 13 }, (_, index) => [`Day ${index + 1}`, `Stop ${index + 1}`])
const TRIP_BLOCK = [
  '```kp-ui',
  '<Stack gap="lg">',
  '<Heading level="2">Trip plan</Heading>',
  '<Table>',
  '| Time | Place |',
  '| --- | --- |',
  ...STOPS.map((stop) => `| ${stop.join(' | ')} |`),
  '</Table>',
  '</Stack>',
  '```'
].join('\n')
const TRIP = `Here is the **draft**.

${TRIP_BLOCK}

Book with [the ferry](https://example.com/ferry):

- Bring a passport
- Arrive early`

const EXAMPLES =
  'Write it so:\n\n> ```kp-ui\n> <Text>A</Text>\n> ```\n\n- Or so:\n\n  ```kp-ui\n  <Text>B</Text>\n  ```\n\n```ts\nconst a = 1\n```'

const [CHAT] = buildBenchDataset(1, 1)
const NO_RUNS: ReadonlyMap<string, never[]> = new Map()
const NO_IDS: ReadonlySet<string> = new Set()
const NO_ORDER: ReadonlyMap<string, number> = new Map()
const NO_DELEGATIONS: ConversationDelegationsState = {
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
const ROW_HANDLERS = { onRetry: () => {}, onDiscard: () => {} }

type Sent = { body: string; from?: 'bot' | 'peer' | 'me' }
/** `shown: false` leaves the rows out, as a windowed list does once they are scrolled away. */
type ChatProps = { messages: readonly Sent[]; shown?: boolean; virtualized?: boolean }

function sharedMessages(kind: 'group' | 'direct', sent: readonly Sent[]): MessageView[] {
  const template = (kind === 'group' ? CHAT!.groupMessages : CHAT!.directMessages)[0]!
  return sent.map(({ body, from = 'bot' }, index) => ({
    ...template,
    clientId: ClientMessageIdSchema.parse(template.clientId.replace(/.$/, String(index + 1))),
    serverSeq: index + 1,
    senderId: from === 'peer' ? CHAT!.contact.id : BENCH_ME_ID,
    senderKind: from === 'bot' ? 'bot' : 'person',
    senderBotId: from === 'bot' ? BENCH_BOT_ID : null,
    kind: from === 'bot' ? 'bot_reply' : 'text',
    body
  }))
}

function listProps(messages: readonly MessageView[], shown: boolean, virtualized: boolean) {
  const { slots } = buildConversationTranscriptSlots({
    messages,
    accountId: BENCH_ME_ID,
    isSystemMessage: isGroupSystemOrEventMessage,
    trackedAnchorKeys: NO_IDS,
    hasBottomRuns: false
  })
  const virtualItems = shown
    ? slots.map(({ key }, index): VirtualItem => ({
        key,
        index,
        start: index * 100,
        size: 100,
        end: index * 100 + 100,
        lane: 0
      }))
    : []
  return {
    slots: shown || virtualized ? slots : [],
    virtualized,
    virtualItems,
    totalSize: slots.length * 100,
    measureElement: () => {},
    accountId: BENCH_ME_ID,
    visibleMessages: messages,
    byTriggerMessageKey: NO_RUNS,
    bottomRuns: [],
    allActiveRunIds: NO_IDS,
    workingOrderByRunId: NO_ORDER,
    resolvedResetKey: 'chat',
    latestMessageKey: null,
    latestMessageBotId: null,
    forwardAvatarDirectory: {},
    mentionHints: [],
    highlightedMessageId: null,
    selectionMode: false,
    rowHandlers: ROW_HANDLERS
  }
}

function GroupChat({ messages, shown = true, virtualized = false }: ChatProps): React.JSX.Element {
  return (
    <UnifiedGroupVirtualizedList
      {...listProps(sharedMessages('group', messages), shown, virtualized)}
      group={CHAT!.groupConversation}
      localBots={[]}
    />
  )
}

function PersonChat({ messages, shown = true, virtualized = false }: ChatProps): React.JSX.Element {
  return (
    <ContactChatVirtualizedList
      {...listProps(sharedMessages('direct', messages), shown, virtualized)}
      conversation={CHAT!.directConversation}
      ownBots={[]}
      person={CHAT!.contact}
      delegations={NO_DELEGATIONS}
    />
  )
}

function PrivateChat({ messages, shown = true }: ChatProps): React.JSX.Element {
  const rows = messages.map(({ body, from = 'bot' }, index): PrivateChatMessage => ({
    messageId: `private-${index}`,
    peerEndpointId: 'person:peer:laptop',
    direction: from === 'me' ? 'outgoing' : 'incoming',
    senderEndpointId: 'person:peer:laptop',
    recipientEndpointId: 'person:me:laptop',
    body,
    replyToMessageId: null,
    senderKind: from === 'bot' ? 'bot' : 'person',
    botMeta:
      from === 'bot'
        ? { botId: 'planner', botName: 'Planner', ownerEndpointId: 'person:peer:laptop' }
        : null,
    envelopeId: `envelope-${index}`,
    deliveryState: 'received',
    transport: 'direct_lan',
    createdAt: `2026-12-08T15:0${index}:00.000Z`
  }))
  return <PrivateModeTimeline peerName="Riya" messages={shown ? rows : []} files={[]} />
}

const CHATS = [
  { chat: 'a group', Chat: GroupChat, virtualized: false },
  { chat: 'a windowed group', Chat: GroupChat, virtualized: true },
  { chat: 'a person', Chat: PersonChat, virtualized: false },
  { chat: 'a windowed person', Chat: PersonChat, virtualized: true },
  { chat: 'Private Mode', Chat: PrivateChat, virtualized: false }
]

const send = vi.fn<NativeChatBotKickoffView['send']>(() => Promise.resolve(true))
/** A chat that could tell a Bot things, to show that a shared message still does not. */
const BOT_CHAT: NativeChatBotKickoffView = {
  live: false,
  send,
  sendBlockedReason: () => undefined,
  bot: null,
  sessionId: 'session',
  firstScreen: null,
  firstKickoffId: null
}
const wrapper = ({ children }: { children: React.ReactNode }): React.JSX.Element => (
  <TooltipProvider>
    <NativeChatBotKickoffContext.Provider value={BOT_CHAT}>
      {children}
    </NativeChatBotKickoffContext.Provider>
  </TooltipProvider>
)

const RAW_SOURCE = /<\/?[A-Z]|kp-ui|```/

function expectTrip(container: HTMLElement): void {
  expect(screen.getByRole('heading', { name: 'Trip plan' })).toBeTruthy()
  const table = within(container).getByRole('table')
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent)
  ).toEqual(['Time', 'Place'])
  expect(
    [...table.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('td')].map((cell) => cell.textContent)
    )
  ).toEqual(STOPS)
  expect(container.querySelector('strong')?.textContent).toBe('draft')
  expect(screen.getByRole('link', { name: 'the ferry' }).getAttribute('href')).toBe(
    'https://example.com/ferry'
  )
  expect([...container.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
    'Bring a passport',
    'Arrive early'
  ])
  expect(container.textContent).not.toMatch(RAW_SOURCE)
  expect(container.querySelector('[data-native-chat-code-block]')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Wrap lines' })).toBeNull()
}

beforeEach(clearKpUiImages)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe.each(CHATS)("a Bot's message in $chat", ({ Chat, virtualized }) => {
  it('draws its heading and table between the words around them', () => {
    const { container } = render(<Chat messages={[{ body: TRIP }]} virtualized={virtualized} />, {
      wrapper
    })
    expect(container.querySelectorAll('[data-kp-ui-block]')).toHaveLength(1)
    expectTrip(container)
  })

  it('draws the same again once its row comes back', () => {
    const messages = [{ body: TRIP }]
    const { container, rerender } = render(<Chat messages={messages} virtualized={virtualized} />, {
      wrapper
    })
    for (let pass = 0; pass < 2; pass += 1) {
      rerender(<Chat messages={messages} virtualized={virtualized} shown={false} />)
      expect(screen.queryByRole('table')).toBeNull()
      rerender(<Chat messages={messages} virtualized={virtualized} />)
      expectTrip(container)
    }
  })

  it('never shows its source while the message grows', () => {
    const { container, rerender } = render(
      <Chat messages={[{ body: 'Here' }]} virtualized={virtualized} />,
      { wrapper }
    )
    for (let length = 11; length < TRIP.length; length += 13) {
      rerender(<Chat messages={[{ body: TRIP.slice(0, length) }]} virtualized={virtualized} />)
      expect(container.textContent).not.toMatch(RAW_SOURCE)
      expect(container.querySelector('[data-native-chat-code-block]')).toBeNull()
    }
    rerender(<Chat messages={[{ body: TRIP }]} virtualized={virtualized} />)
    expectTrip(container)
  })

  it('keeps an example in a quote or a list, and ordinary code, as code to copy', () => {
    const { container } = render(
      <Chat messages={[{ body: EXAMPLES }]} virtualized={virtualized} />,
      {
        wrapper
      }
    )
    expect(container.querySelector('[data-kp-ui-block]')).toBeNull()
    expect(
      [...container.querySelectorAll('[data-native-chat-code-block] pre')].map((pre) =>
        pre.textContent?.trim()
      )
    ).toEqual(['<Text>A</Text>', '<Text>B</Text>', 'const a = 1'])
    expect(screen.getAllByRole('button', { name: 'Copy code' })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: 'Wrap lines' })).toHaveLength(3)
  })

  it('leaves what a person wrote as they wrote it', () => {
    const { container } = render(
      <Chat
        messages={[
          { body: TRIP_BLOCK, from: 'peer' },
          { body: TRIP_BLOCK, from: 'me' }
        ]}
        virtualized={virtualized}
      />,
      { wrapper }
    )
    expect(container.querySelector('[data-kp-ui-block], table, [role="heading"]')).toBeNull()
    expect(container.textContent?.match(/<Heading level="2">Trip plan<\/Heading>/g)).toHaveLength(2)
  })

  it('answers for nobody and searches for no photo, yet can still be read through', async () => {
    const searchImage = vi.fn(() =>
      Promise.resolve({
        ok: true,
        value: { found: true, url: 'https://images.example.test/a.jpg', alt: null }
      })
    )
    vi.stubGlobal('api', { ...window.api, people: { ...window.api?.people, searchImage } })
    // Another chat of this reader has already found the photo.
    requestKpUiImage({ query: 'harbor', aspect: null })
    await act(() => Promise.resolve())
    searchImage.mockClear()
    const { container } = render(
      <Chat
        messages={[
          {
            body: '```kp-ui\n<SearchImage query="harbor" alt="The harbor" /><SearchImage query="old town" /><Tabs><Tab label="One">First</Tab><Tab label="Two">Second</Tab></Tabs><Button action="book" confirm="Sure?">Book</Button>\n```'
          }
        ]}
        virtualized={virtualized}
      />,
      { wrapper }
    )
    await act(() => Promise.resolve())
    expect(searchImage).not.toHaveBeenCalled()
    expect(container.querySelector('[data-kp-ui="SearchImage"] img')).toBeNull()
    expect(screen.getByRole('img', { name: 'The harbor' }).textContent).toBe(
      'The harborPhoto unavailable'
    )
    const book = screen.getByRole('button', { name: 'Book' })
    expect(book).toHaveProperty('disabled', true)
    fireEvent.click(book)
    expect(screen.queryByRole('group', { name: 'Sure?' })).toBeNull()
    expect(send).not.toHaveBeenCalled()
    const [, second] = container.querySelectorAll<HTMLElement>('[data-kp-ui="Tab"]')
    expect(second?.inert).toBe(true)
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Two' }), { button: 0 })
    expect(second?.inert).toBe(false)
  })

  it('works a block out from the ones before it, past a list that hides it', () => {
    const { container } = render(
      <Chat
        messages={[
          {
            body: '```kp-ui\n<State plan="team" /><ChoiceGroup bind="plan" label="Plan" options="starter:Starter,team:Team" />\n```\n\n- ```js\n  run()\n  ```\n\n```kp-ui\n<Metric label="Cost" value={fmt((plan == "team" ? 24 : 12) * 12, "usd")} />\n```\n'
          }
        ]}
        virtualized={virtualized}
      />,
      { wrapper }
    )
    expect(container.textContent?.match(/\$\d+/g)).toEqual(['$288'])
    fireEvent.click(screen.getByRole('radio', { name: 'Starter' }))
    expect(container.textContent?.match(/\$\d+/g)).toEqual(['$144'])
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps what the reader sets in one message out of the next', () => {
    const body =
      '```kp-ui\n<State on=false /><Toggle bind="on" label="Return" /><Text>{on ? "Round trip" : "One way"}</Text>\n```'
    const { container } = render(
      <Chat messages={[{ body }, { body }]} virtualized={virtualized} />,
      { wrapper }
    )
    const fares = (): (string | null)[] =>
      [...container.querySelectorAll('[data-kp-ui="Text"]')].map((text) => text.textContent)
    expect(fares()).toEqual(['One way', 'One way'])
    fireEvent.click(screen.getAllByRole('switch', { name: 'Return' })[1]!)
    expect(fares()).toEqual(['One way', 'Round trip'])
  })
})
