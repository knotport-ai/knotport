// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import * as hosts from '@/lib/bot-hosts'
import { emitPeerMailReturnedWindowEvent } from '@/lib/peer-mail-returned-window-event'
import * as rpc from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Bot } from '../../../../shared/bot-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type {
  BotRequestCard,
  BotRequestCardReading
} from '../../../../shared/bots/bot-request-card'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { useFoldedIntoBotRequest } from './bot-request-folded-mail'
import { NativeChatVisualOwnerContext } from './media/visuals/native-chat-visual-owner'
import {
  NativeChatDisclosureContext,
  useNativeChatDisclosures
} from './messages/disclosure/native-chat-disclosure-store'
import { NativeChatBotUpdateFold } from './messages/rows/NativeChatBotUpdateFold'
import { NativeChatBotRequestCard } from './NativeChatBotRequestCard'
import { NativeChatFoldedBotRequest } from './NativeChatFoldedBotRequest'
import { NativeChatFollowedRequestsContext } from './use-bot-request-reading'
import { NativeChatTranscriptScrollContext } from './viewport/scroll/native-chat-transcript-scroll-context'

const owner = { sessionId: 'chat', worktreeId: 'workspace', target: { kind: 'local' } } as const
const WAITING: BotRequestCardReading = { outcome: null, answer: null, mailIds: [] }
const ANSWER = 'The second sample is larger.'
const bot = makeTestBot({ name: 'Reviewer' })

// Each test asks by its own mail, as what a window has read of a request outlives its rows.
let asked = 0
let messageId = ''
let reading = WAITING
let bots: Bot[] = [bot]
/** What is read of one request alone, where a test has several. */
const readingOf = new Map<string, BotRequestCardReading>()
const reads = vi.fn(async (_host: unknown, _method: string, params?: unknown) => {
  const asks = z.object({ messageId: z.string() }).parse(params)
  return readingOf.get(asks.messageId) ?? reading
})
let followsEnd = false
const readerLeavesEnd = vi.fn(() => {
  followsEnd = false
})
const scrollRoot = () => document.querySelector<HTMLElement>('[data-native-chat-scroll]')!
const SCROLL = {
  canAdjustToolRunScroll: () => false,
  adjustToolRunScroll: () => {},
  isFollowingEnd: () => followsEnd,
  readerLeavesEnd,
  scrollMessageToTop: (element: HTMLElement, _edge?: 'start', inset = 0) => {
    scrollRoot().scrollTop += element.getBoundingClientRect().top + inset
  }
}

beforeEach(() => {
  messageId = `ask-${(asked += 1)}`
  reading = WAITING
  bots = [bot]
  reads.mockClear()
  readingOf.clear()
  readerLeavesEnd.mockClear()
  followsEnd = false
  vi.spyOn(catalog, 'useBots').mockImplementation(() => bots)
  vi.spyOn(hosts, 'callBotRpc').mockImplementation(reads)
  vi.spyOn(rpc, 'callRuntimeRpc').mockImplementation(reads)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const answered = (
  id = messageId,
  answer = ANSWER,
  answerId = `reply-${id}`
): BotRequestCardReading => ({
  outcome: 'answered',
  answer,
  answerId,
  mailIds: [`reply-${id}`]
})

const row = (id: string, botRequest?: BotRequestCard): NativeChatMessage => ({
  id,
  role: 'system',
  source: 'transcript',
  timestamp: null,
  blocks: [{ type: 'text', text: `Row ${id}`, tone: 'notice', botRequest }]
})

const requestOf = (message: NativeChatMessage): BotRequestCard | undefined =>
  message.blocks[0]?.type === 'text' ? message.blocks[0].botRequest : undefined

function drawUpdate(message: NativeChatMessage): React.ReactNode {
  const card = requestOf(message)
  return card ? (
    <NativeChatBotRequestCard
      card={card}
      cardId={message.id}
      timestamp={message.timestamp}
      fallback=""
    />
  ) : (
    message.id
  )
}

function Updates({
  card,
  rows: given,
  folded = true
}: {
  card: BotRequestCard
  rows?: readonly NativeChatMessage[]
  folded?: boolean
}): React.JSX.Element {
  // A new list each time: the catalog here tells no row of its change by itself.
  const rows = given ? [...given] : [row('request', card), row('other')]
  const disclosures = useNativeChatDisclosures(card.messageId)
  const mailTaken = useFoldedIntoBotRequest({
    kind: 'agent',
    senders: [],
    orchestration: {
      message: 'mail-notice',
      mailbox: 'term',
      dispatchId: null,
      messages: [
        {
          messageId: `reply-${card.messageId}`,
          runId: 'r',
          from: 'a',
          content: { subject: [0, 0] }
        }
      ]
    }
  })
  return (
    <TooltipProvider>
      <NativeChatVisualOwnerContext.Provider value={owner}>
        <NativeChatDisclosureContext.Provider value={disclosures}>
          <output>{mailTaken ? 'mail taken in' : 'mail drawn'}</output>
          <NativeChatTranscriptScrollContext.Provider value={SCROLL}>
            <div data-native-chat-scroll="">
              {folded ? (
                <NativeChatBotUpdateFold updates={rows} renderUpdate={drawUpdate} />
              ) : (
                rows.map((message) => <div key={message.id}>{drawUpdate(message)}</div>)
              )}
            </div>
          </NativeChatTranscriptScrollContext.Provider>
        </NativeChatDisclosureContext.Provider>
      </NativeChatVisualOwnerContext.Provider>
    </TooltipProvider>
  )
}

const cardTo = (client?: BotRequestCard['client']): BotRequestCard => ({
  purpose: 'question',
  messageId,
  subject: 'Compare samples',
  toBotId: bot.id,
  toBotName: bot.name,
  ...(client ? { client } : {})
})

const updates = () => document.querySelector('[data-native-chat-bot-fold-toggle]')!
const member = (id: string) =>
  document.querySelector<HTMLElement>(`[data-native-chat-bot-fold-member="${id}"]`)
const isOpen = () => updates().getAttribute('aria-expanded') === 'true'

/** The asked bot's chat changed, as it does when it answers. */
function chatChanges(
  card: BotRequestCard,
  view: ReturnType<typeof render>,
  chat: string,
  rows?: readonly NativeChatMessage[]
) {
  bots = [{ ...bot, chatSessionId: chat }]
  view.rerender(<Updates card={card} rows={rows} />)
}

it('opens closed updates on an answer that lands for a request among them, once', async () => {
  const card = cardTo()
  const view = render(<Updates card={card} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  expect(isOpen()).toBe(false)
  expect(screen.getByRole('status').textContent).toBe('mail drawn')

  reading = answered()
  chatChanges(card, view, 'replied')
  await waitFor(() => expect(isOpen()).toBe(true))
  // The card shows the answer at once, and its mail draws no row of its own.
  expect(document.body.textContent).toContain(ANSWER)
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('mail taken in'))

  // The reader's close holds as the bot's chat goes on.
  fireEvent.click(updates())
  await waitFor(() => expect(document.body.textContent).not.toContain(ANSWER))
  const before = reads.mock.calls.length
  chatChanges(card, view, 'went on')
  await waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before))
  await act(async () => {})
  expect(isOpen()).toBe(false)
})

it.each([
  { to: 'an agent here', client: undefined, closes: 'before' },
  {
    to: 'a paired computer',
    client: { installationId: 'studio', computer: 'Studio' },
    closes: 'before'
  },
  { to: 'an agent here', client: undefined, closes: 'as' }
])(
  'opens again on the result $to sends $closes the updates close on its acceptance',
  async (test) => {
    const card = cardTo(test.client)
    const view = render(<Updates card={card} />)
    await waitFor(() => expect(reads).toHaveBeenCalledOnce())
    let reply = 0
    const replies = async (answer: string, answerId: string): Promise<void> => {
      reading = answered(messageId, answer, answerId)
      const before = reads.mock.calls.length
      if (test.client) {
        act(() => emitPeerMailReturnedWindowEvent(LOCAL_EXECUTION_HOST_ID))
      } else {
        chatChanges(card, view, `reply-${(reply += 1)}`)
      }
      await waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before))
      await act(async () => {})
    }
    await replies('On it.', 'acceptance')
    expect(isOpen()).toBe(true)
    expect(document.body.textContent).toContain('On it.')

    fireEvent.click(updates())
    expect(isOpen()).toBe(false)
    if (test.closes === 'before') {
      await waitFor(() => expect(member('request')).toBeNull())
      // The same reply read again is no news.
      await replies('On it.', 'acceptance')
      expect(isOpen()).toBe(false)
    }

    await replies(ANSWER, 'result')
    expect(isOpen()).toBe(true)
    expect(document.body.textContent).toContain(ANSWER)

    // Closed on the result, it stays closed however often that is read.
    fireEvent.click(updates())
    await waitFor(() => expect(member('request')).toBeNull())
    await replies(ANSWER, 'result')
    expect(isOpen()).toBe(false)
  }
)

it('shows the result in a card the reader closed on its acceptance', async () => {
  const card = cardTo()
  const view = render(<Updates card={card} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  reading = answered(messageId, 'On it.', 'acceptance')
  chatChanges(card, view, 'accepted')
  await waitFor(() => expect(document.body.textContent).toContain('On it.'))
  fireEvent.click(member('request')!.querySelector('[aria-expanded="true"]')!)
  await waitFor(() => expect(document.body.textContent).not.toContain('On it.'))

  reading = answered(messageId, ANSWER, 'result')
  chatChanges(card, view, 'finished')
  await waitFor(() => expect(document.body.textContent).toContain(ANSWER))
})

it('stays closed on a request answered before this window read it, and takes in its mail', async () => {
  reading = answered()
  render(<Updates card={cardTo()} />)
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('mail taken in'))
  expect(isOpen()).toBe(false)
})

it('reads a request once for its fold and its card, opened by hand', async () => {
  const card = cardTo()
  const view = render(<Updates card={card} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  fireEvent.click(updates())
  await act(async () => {})
  expect(reads).toHaveBeenCalledOnce()

  // The open card shows what the updates read.
  reading = answered()
  chatChanges(card, view, 'replied')
  await waitFor(() => expect(document.body.textContent).toContain(ANSWER))
  expect(reads.mock.calls.length).toBeLessThanOrEqual(3)
})

it('follows an ask to a paired computer by the mail that comes back from it', async () => {
  render(<Updates card={cardTo({ installationId: 'studio', computer: 'Studio' })} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  reading = answered()
  act(() => emitPeerMailReturnedWindowEvent(LOCAL_EXECUTION_HOST_ID))
  await waitFor(() => expect(isOpen()).toBe(true))
  expect(document.body.textContent).toContain(ANSWER)
  expect(screen.getByRole('status').textContent).toBe('mail taken in')
})

it('reads nothing for a request that was not sent', async () => {
  render(<Updates card={{ ...cardTo(), messageId: undefined, refusal: 'bot_paused' }} />)
  await act(async () => {})
  expect(reads).not.toHaveBeenCalled()
})

it('opens again on an answer that lands while the updates close', async () => {
  const card = cardTo()
  const view = render(<Updates card={card} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  fireEvent.click(updates())
  expect(isOpen()).toBe(true)
  fireEvent.click(updates())
  // Still drawn, on its way out.
  expect(isOpen()).toBe(false)
  expect(member('request')).not.toBeNull()

  reading = answered()
  chatChanges(card, view, 'replied')
  await waitFor(() => expect(isOpen()).toBe(true))
  expect(document.body.textContent).toContain(ANSWER)
})

it.each([
  { drawnIn: 'updates being closed', open: false, tells: 1 },
  { drawnIn: 'open updates', open: true, tells: 0 },
  { drawnIn: 'the chat itself', open: null, tells: 0 }
])('counts an answer drawn in $drawnIn as shown: $tells left to tell', async ({ open, tells }) => {
  const card = cardTo()
  const onAnswered = vi.fn()
  const view = (drawn: boolean, followed: boolean) => (
    <TooltipProvider>
      <NativeChatFollowedRequestsContext.Provider value={open}>
        {drawn ? drawUpdate(row('request', card)) : null}
      </NativeChatFollowedRequestsContext.Provider>
      {followed ? (
        <NativeChatFoldedBotRequest card={card} sentAt={null} onAnswered={onAnswered} />
      ) : null}
    </TooltipProvider>
  )
  // One follower reads the request, first waiting and then answered, with its card drawn.
  const first = render(view(false, true))
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  await act(async () => {})
  first.rerender(view(true, false))
  first.unmount()
  reading = answered()
  const reader = render(
    <NativeChatFoldedBotRequest card={card} sentAt={null} onAnswered={() => {}} />
  )
  await act(async () => {})
  reader.unmount()

  const second = render(view(true, false))
  await act(async () => {})
  second.rerender(view(true, true))
  await act(async () => {})
  expect(onAnswered).toHaveBeenCalledTimes(tells)
})

it('stays closed as a request whose answer was seen on its own row folds', async () => {
  const card = cardTo()
  const view = render(<Updates card={card} folded={false} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  reading = answered()
  bots = [{ ...bot, chatSessionId: 'replied' }]
  view.rerender(<Updates card={card} folded={false} />)
  await waitFor(() => expect(document.body.textContent).toContain(ANSWER))
  view.rerender(<Updates card={card} />)
  await act(async () => {})
  expect(isOpen()).toBe(false)
})

/** A hundred updates, the first and the fiftieth of them requests. */
function longRun() {
  const card = cardTo()
  const later = { ...cardTo(), messageId: `${messageId}-later` }
  const rows = Array.from({ length: 100 }, (_, index) =>
    row(`row-${index}`, index === 0 ? card : index === 49 ? later : undefined)
  )
  return { card, later, rows }
}

it('follows a request a long run has scrolled away, and draws its row on the answer', async () => {
  const { card, later, rows } = longRun()
  const view = render(<Updates card={card} rows={rows} />)
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
  readingOf.set(card.messageId!, answered(card.messageId))
  chatChanges(card, view, 'replied', rows)
  await waitFor(() => expect(isOpen()).toBe(true))
  expect(document.body.textContent).toContain(ANSWER)
  expect(member('row-49')).toBeNull()

  readingOf.set(later.messageId, answered(later.messageId, 'The later answer.'))
  chatChanges(card, view, 'replied again', rows)
  await waitFor(() => expect(member('row-49')?.textContent).toContain('The later answer.'))
  // It was drawn in the open updates, so closing them holds.
  fireEvent.click(updates())
  await waitFor(() => expect(member('row-49')).toBeNull())
  expect(isOpen()).toBe(false)
})

/** A chat 400px tall over the run: its line at 0, then a row every 28px once it is open, `grown.by` more
 *  for the row at `grown.at`. */
function layOut(scrollTop: number, rowCount: number, grown = { at: rowCount, by: 0 }) {
  Object.defineProperties(scrollRoot(), {
    clientHeight: { value: 400 },
    scrollHeight: { get: () => (isOpen() ? 28 * (rowCount + 1) + grown.by : 400) }
  })
  scrollRoot().scrollTop = scrollTop
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const id = this.dataset.nativeChatBotFoldMember
    if (id !== undefined) {
      const at = Number(id.slice(4))
      const top = 28 * (at + 1) + (at > grown.at ? grown.by : 0) - scrollRoot().scrollTop
      return new DOMRect(0, top, 300, 28 + (at === grown.at ? grown.by : 0))
    }
    const fold = this.dataset.nativeChatBotFold !== undefined
    return new DOMRect(0, fold ? -scrollRoot().scrollTop : 0, 300, fold ? 28 : 400)
  })
}

async function answerLater(scrollTop: number) {
  const { card, later, rows } = longRun()
  const view = render(<Updates card={card} rows={rows} />)
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
  layOut(scrollTop, rows.length)
  readingOf.set(later.messageId, answered(later.messageId))
  chatChanges(card, view, 'replied', rows)
  await waitFor(() => expect(member('row-49')?.textContent).toContain(ANSWER))
}

it('brings the answer in a long run into view, and stops following the end', async () => {
  followsEnd = true
  await answerLater(0)
  await waitFor(() => expect(member('row-49')!.getBoundingClientRect().top).toBe(4))
  expect(readerLeavesEnd).toHaveBeenCalledOnce()
})

it('goes nowhere once the reader scrolls', async () => {
  // Held until the reader has moved, as the frames after the answer are.
  const frames: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(run))
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames[id - 1] = () => {}
  })
  await answerLater(0)
  fireEvent.wheel(scrollRoot())
  for (let index = 0; index < Math.min(frames.length, 40); index += 1) {
    act(() => frames[index]!(0))
  }
  expect(scrollRoot().scrollTop).toBe(0)
})

it('leaves a reader elsewhere in the chat where they are', async () => {
  followsEnd = false
  await answerLater(600)
  await act(async () => {})
  expect(scrollRoot().scrollTop).toBe(600)
  expect(readerLeavesEnd).not.toHaveBeenCalled()
})

/** Answers the request at `at` of a short run in a chat laid out over it. */
async function answerAt(at: number, rowCount: number, grown?: { at: number; by: number }) {
  const card = cardTo()
  const rows = Array.from({ length: rowCount }, (_, index) =>
    row(`row-${index}`, index === at ? card : undefined)
  )
  const view = render(<Updates card={card} rows={rows} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  layOut(0, rowCount, grown)
  reading = answered()
  chatChanges(card, view, 'replied', rows)
  await waitFor(() => expect(document.body.textContent).toContain(ANSWER))
  await act(async () => {})
}

// Twenty updates are 588px, so the end shows from 188 on: the ninth at 64, the fourth not at all.
it.each([
  { where: 'all the updates show', at: 0, rows: 2, follows: true, leaves: 0 },
  { where: 'the answer shows far above the end', at: 8, rows: 20, follows: true, leaves: 0 },
  { where: 'the answer would leave the view', at: 3, rows: 20, follows: true, leaves: 1 },
  { where: 'the answer shows to a reader off the end', at: 8, rows: 20, follows: false, leaves: 0 }
])('leaves the end $leaves times where $where', async ({ at, rows, follows, leaves }) => {
  followsEnd = follows
  await answerAt(at, rows)
  expect(readerLeavesEnd).toHaveBeenCalledTimes(leaves)
  if (leaves) {
    await waitFor(() => expect(member(`row-${at}`)!.getBoundingClientRect().top).toBe(4))
  } else {
    expect(scrollRoot().scrollTop).toBe(0)
  }
})

it.each([
  { what: 'the answer itself grows out of view', grows: 8, moves: false, leaves: 1 },
  { what: 'an update under it grows', grows: 12, moves: false, leaves: 0 },
  { what: 'the answer grows after the reader moved', grows: 8, moves: true, leaves: 0 }
])('leaves the end $leaves times as $what', async ({ grows, moves, leaves }) => {
  const watched = new Map<Element, () => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly seen = new Set<Element>()
      constructor(private readonly notify: () => void) {}
      observe(element: Element) {
        this.seen.add(element)
        watched.set(element, this.notify)
      }
      unobserve(element: Element) {
        watched.delete(element)
      }
      disconnect() {
        this.seen.forEach((element) => watched.delete(element))
      }
    }
  )
  followsEnd = true
  const grown = { at: grows, by: 0 }
  await answerAt(8, 20, grown)
  if (moves) {
    fireEvent.wheel(scrollRoot())
  }
  grown.by = 200
  act(() => watched.get(member('row-8')!)?.())
  expect(readerLeavesEnd).toHaveBeenCalledTimes(leaves)
  if (leaves) {
    await waitFor(() => expect(member('row-8')!.getBoundingClientRect().top).toBe(4))
  }
})

it('keeps the answer when a read asked for earlier comes back after it', async () => {
  const card = cardTo()
  let finishFirst = (_result: BotRequestCardReading): void => {}
  reads.mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
  const view = render(<Updates card={card} />)
  await waitFor(() => expect(reads).toHaveBeenCalledOnce())
  fireEvent.click(updates())
  reading = answered()
  chatChanges(card, view, 'replied')
  await waitFor(() => expect(document.body.textContent).toContain('Reviewer'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('mail taken in'))
  const before = reads.mock.calls.length
  await act(async () => finishFirst(WAITING))
  // Nothing went back to waiting, so nothing is read again.
  expect(reads).toHaveBeenCalledTimes(before)
})
