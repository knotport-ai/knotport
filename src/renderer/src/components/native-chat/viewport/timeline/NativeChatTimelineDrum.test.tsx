// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { useMemo, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatMessageSlot } from '../../conversation/slots/native-chat-transcript-slots'
import type { NativeChatOlderPageResult } from '../history/native-chat-pagination'
import {
  useNativeChatNavigation,
  useNativeChatNavigationRequest
} from '../navigation/use-native-chat-transcript-navigation'
import { NativeChatTimelineDrum } from './NativeChatTimelineDrum'
import type { NativeChatTimelineOutlineEntry } from './native-chat-timeline-items'
import { fakeTimelineFrames, type TimelineFrames } from './timeline-frames.test-fixture'
import { TimelineLink, TimelineLinkContext } from './timeline-link'
import { useNativeChatTimeline } from './use-native-chat-timeline'

const PANE = 600
const ROW = 400
const CHAT = 'chat-1'

const slot = (id: string, turnKey: string, text: string): NativeChatMessageSlot => {
  const message: NativeChatMessage = {
    id,
    role: id === turnKey ? 'user' : 'assistant',
    source: 'transcript',
    timestamp: null,
    blocks: [{ type: 'text', text }]
  }
  return {
    kind: 'message',
    message,
    turnKey,
    activeTurnIsWorking: false,
    trailingRun: false,
    receipt: undefined,
    status: undefined,
    folded: false,
    drawsMessage: true,
    turnFolds: false,
    turnDiff: undefined,
    estimatedHeight: ROW
  }
}

const OLDER = [
  slot('ask-1', 'ask-1', 'Compare the two builds'),
  slot('aside-1', 'ask-1', 'Reading both logs first.'),
  slot('answer-1', 'ask-1', 'The second build is slower because of its cache.')
]
const LOADED = [
  slot('ask-2', 'ask-2', 'Clear it then'),
  slot('answer-2', 'ask-2', 'Cleared.'),
  slot('ask-3', 'ask-3', 'Run it again')
]
const OUTLINE: NativeChatTimelineOutlineEntry[] = [
  {
    id: 'ask-1',
    text: 'Compare the two builds',
    hasImages: false,
    reply: 'The second build is slower because of its cache.',
    humanRequest: true
  }
]

let frames: TimelineFrames

beforeEach(() => {
  frames = fakeTimelineFrames()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(PANE)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const noop = (): void => {}

function mountChat(loaded: readonly NativeChatMessageSlot[] = LOADED) {
  const page = Promise.withResolvers<NativeChatOlderPageResult>()
  const loadEarlier = vi.fn(() => page.promise)
  const scrollMessageToTop =
    vi.fn<Parameters<typeof useNativeChatNavigation>[0]['scrollMessageToTop']>()
  const link = new TimelineLink()

  function Chat({ slots }: { slots: readonly NativeChatMessageSlot[] }) {
    const scrollRef = useRef<HTMLDivElement>(null)
    const request = useNativeChatNavigationRequest(slots, CHAT, true)
    const timeline = useNativeChatTimeline({
      scrollRef,
      shown: true,
      slots,
      outline: slots === LOADED ? OUTLINE : null,
      bot: null,
      agent: 'unknown',
      botChat: false,
      awaitingInput: false
    })
    const navigation = useNativeChatNavigation({
      request,
      rail: timeline.jumps,
      slots,
      waitingSlots: [],
      conversation: [],
      subagentRows: new Map(),
      roster: undefined,
      journalItems: undefined,
      subagentId: null,
      transcriptKey: CHAT,
      session: { sessionId: CHAT, readPhase: 'ready' },
      isVisible: true,
      loadEarlier,
      holdHistory: noop,
      releaseHistory: noop,
      scrollRef,
      scrollMessageToTop,
      readerLeavesEnd: noop,
      readerAtEnd: () => false,
      scrollToBottom: noop
    })
    return (
      <>
        <div ref={scrollRef}>
          <div data-native-chat-window="">
            {slots.map(({ message, updates }, index) => (
              <div key={message.id} data-index={index} data-testid={message.id}>
                {/* As the updates do: they open for a jump to one of them that names no place. */}
                {updates?.map(({ id }) =>
                  request.railJump?.messageId === id && request.railJump.offset === undefined ? (
                    <div key={id} data-native-chat-bot-fold-member={id} data-testid={`in:${id}`} />
                  ) : null
                )}
              </div>
            ))}
          </div>
        </div>
        <NativeChatTimelineDrum
          timeline={timeline}
          scrollRef={scrollRef}
          readRowStart={(index) => index * ROW}
          onReaderScroll={noop}
          navigation={navigation}
        />
      </>
    )
  }

  function Root({ slots }: { slots: readonly NativeChatMessageSlot[] }) {
    const value = useMemo(
      () => ({
        link,
        chatKey: CHAT,
        searchOpen: true,
        openSearch: noop,
        closeSearch: noop
      }),
      []
    )
    return (
      <TooltipProvider>
        <TimelineLinkContext value={value}>
          <Chat slots={slots} />
        </TimelineLinkContext>
      </TooltipProvider>
    )
  }

  const view = render(<Root slots={loaded} />)
  return {
    link,
    loadEarlier,
    scrollMessageToTop,
    loadPage: async () => {
      await act(async () => {
        view.rerender(<Root slots={[...OLDER, ...LOADED]} />)
        page.resolve('applied')
      })
    }
  }
}

const reading = (): string | null =>
  screen.getByRole('slider', { name: 'Chat timeline' }).getAttribute('aria-valuetext')

it.each([
  { picked: 'reply', query: 'slower', row: 'answer-1', said: 'The second build is slower' },
  { picked: 'prompt', query: 'compare', row: 'ask-1', said: 'Compare the two builds' }
])('lands on the $picked a search picked before its history was loaded', async (pick) => {
  const chat = mountChat()
  frames.settle()
  act(() => chat.link.update({ search: { filter: 'all', query: pick.query } }))
  frames.settle()
  const { drum } = chat.link.read()
  const hit = drum!.items.findIndex(({ text }) => text.startsWith(pick.said))
  expect(drum!.items[hit]!.slotIndex).toBeNull()

  act(() => drum!.jumpTo(hit))
  frames.settle()
  expect(chat.loadEarlier).toHaveBeenCalledOnce()
  expect(chat.scrollMessageToTop).not.toHaveBeenCalled()

  await chat.loadPage()
  await waitFor(() => expect(chat.scrollMessageToTop).toHaveBeenCalled())
  frames.settle()
  // Its own row, a quarter down the pane, and the drum reads it there.
  expect(chat.scrollMessageToTop).toHaveBeenCalledExactlyOnceWith(
    screen.getByTestId(pick.row),
    'start',
    -PANE / 4
  )
  expect(reading()).toContain(pick.said)
})

it.each([
  { place: 'at the end of the chat', height: PANE },
  { place: 'further up', height: PANE * 20 }
])('opens the updates a picked answered question sits in, $place', async ({ height }) => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(height)
  const strip = slot('update', 'ask-2', 'Moved to done.')
  const answered: NativeChatMessage = {
    ...slot('answered', 'ask-2', '').message,
    answeredAsks: [{ uid: 'beds', question: 'Beans or peas?' }]
  }
  const chat = mountChat([
    LOADED[0]!,
    { ...strip, updates: [strip.message, answered] },
    ...LOADED.slice(1)
  ])
  frames.settle()
  act(() => chat.link.update({ search: { filter: 'decisions', query: '' } }))
  frames.settle()
  const { drum } = chat.link.read()
  const hit = drum!.items.findIndex(({ text }) => text === 'Beans or peas?')
  expect(drum!.items[hit]).toMatchObject({ rowId: 'answered', slotIndex: 1 })

  act(() => drum!.jumpTo(hit))
  frames.settle()
  await waitFor(() => expect(chat.scrollMessageToTop).toHaveBeenCalled())
  expect(chat.scrollMessageToTop.mock.calls[0]![0].dataset.testid).toBe('in:answered')
  expect(chat.loadEarlier).not.toHaveBeenCalled()
  frames.settle()
  expect(reading()).toContain('Beans or peas?')
})
