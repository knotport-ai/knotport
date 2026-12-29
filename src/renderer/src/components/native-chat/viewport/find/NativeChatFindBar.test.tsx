// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatFindResult } from '../../../../../../shared/native-chat/find/native-chat-session-find'
import { forgetMessageStarsForTest, toggleMessageStar } from '../timeline/message-stars'
import type { TimelineTranscript } from '../timeline/timeline-drum-host'
import { fakeTimelineFrames, type TimelineFrames } from '../timeline/timeline-frames.test-fixture'
import type { TimelineItem } from '../timeline/timeline-item'
import { TimelineDrum } from '../timeline/TimelineDrum'
import { TimelineLinkProvider } from '../timeline/TimelineLinkProvider'
import { NativeChatFindBar } from './NativeChatFindBar'
import { NativeChatHostFindContext, type NativeChatHostFind } from './native-chat-host-find'

const noop = () => {}

function Transcript({
  search,
  settled = false,
  botUnfolded,
  revealRow = noop
}: {
  search: NativeChatHostFind['search']
  settled?: boolean
  botUnfolded?: boolean
  revealRow?: (id: string) => void
}) {
  const [query, setQuery] = useState('preview')
  const rootRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <NativeChatHostFindContext
      value={{
        search,
        items:
          botUnfolded === undefined
            ? []
            : [
                {
                  itemId: 'hidden-reply',
                  revision: 1,
                  sequence: 1,
                  observedAt: 1,
                  turnScope: { kind: 'thread' },
                  body: { kind: 'message', role: 'assistant', blocks: [] }
                }
              ],
        liveItems: settled
          ? [
              {
                itemId: 'latest',
                revision: 2,
                sequence: 2,
                observedAt: 2,
                turnScope: { kind: 'thread' },
                body: { kind: 'message', role: 'assistant', state: 'completed', blocks: [] }
              }
            ]
          : [],
        openAt: async () => false,
        returnToLive: () => {}
      }}
    >
      <div ref={rootRef}>
        <NativeChatFindBar
          isVisible
          find={{
            isOpen: true,
            query,
            setQuery,
            rootRef,
            barRef,
            inputRef,
            close: () => {},
            open: undefined,
            onKeyDownCapture: () => {},
            takeOpenFocus: () => false,
            isOpenedHere: () => true,
            revealMatch: () => {},
            revealRow
          }}
        />
        <div data-native-chat-transcript-column="" data-native-chat-bot-find-unfolded={botUnfolded}>
          <div data-native-chat-row-key="preview">A preview on screen</div>
        </div>
      </div>
    </NativeChatHostFindContext>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('waits for Bot Chat Find to unfold before revealing a host hit', async () => {
  vi.useFakeTimers()
  const revealRow = vi.fn()
  const search: NativeChatHostFind['search'] = async ({ index }) => ({
    complete: true,
    totalMatches: 1,
    covered: [],
    before: 0,
    match:
      index === undefined
        ? null
        : {
            itemId: 'hidden-reply',
            sequence: 1,
            occurrence: 0,
            index
          }
  })
  const view = render(<Transcript search={search} botUnfolded={false} revealRow={revealRow} />)
  await act(() => vi.advanceTimersByTimeAsync(100))
  fireEvent.click(screen.getByRole('button', { name: 'Next match' }))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(revealRow).not.toHaveBeenCalled()

  view.rerender(<Transcript search={search} botUnfolded revealRow={revealRow} />)
  await act(() => vi.advanceTimersByTimeAsync(32))
  expect(revealRow).toHaveBeenCalledExactlyOnceWith('hidden-reply', expect.any(Function))
})

it('clears a known count on host failure and ignores the canceled query on recovery', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<NativeChatFindResult>()
  const search: NativeChatHostFind['search'] = async ({ query, index }) => {
    if (query === 'pending') {
      return pending.promise
    }
    if (index !== undefined || query === 'on screen') {
      throw new Error('Reader offline')
    }
    return { complete: true, totalMatches: 5, match: null, covered: [], before: 0 }
  }
  render(<Transcript search={search} />)
  await act(() => vi.advanceTimersByTimeAsync(100))
  expect(screen.getByText(/^(\d of )?6( found)?$/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByText('Chat search incomplete')).toBeTruthy()
  expect(screen.queryByText(/^(\d of )?6( found)?$/)).toBeNull()

  const input = screen.getByRole('textbox', { name: 'Find in chat' })
  fireEvent.change(input, { target: { value: 'pending' } })
  await act(() => vi.advanceTimersByTimeAsync(100))
  fireEvent.change(input, { target: { value: 'preview' } })
  await act(() => {
    pending.reject(new Error('Canceled request finished late'))
    return vi.advanceTimersByTimeAsync(300)
  })
  expect(screen.queryByText('Chat search incomplete')).toBeNull()
  expect(screen.getByText(/^(\d of )?6( found)?$/)).toBeTruthy()

  fireEvent.change(input, { target: { value: 'on screen' } })
  await act(() => vi.advanceTimersByTimeAsync(100))
  expect(screen.getByText('Chat search incomplete')).toBeTruthy()
  expect(screen.queryByText(/^(\d of )?1( found)?$/)).toBeNull()
})

it.each(['failed', 'incomplete'])(
  'keeps a refreshed count after a %s older step',
  async (outcome) => {
    vi.useFakeTimers()
    const navigation = Promise.withResolvers<NativeChatFindResult>()
    let totalMatches = 5
    const search: NativeChatHostFind['search'] = async ({ index }) =>
      index === undefined
        ? { complete: true, totalMatches, match: null, covered: [], before: 0 }
        : navigation.promise
    const { rerender } = render(<Transcript search={search} />)
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(screen.getByText(/^(\d of )?6( found)?$/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))

    totalMatches = 7
    rerender(<Transcript search={search} settled />)
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(screen.getByText(/^(\d of )?8( found)?$/)).toBeTruthy()
    await act(() => {
      if (outcome === 'failed') {
        navigation.reject(new Error('Reader offline'))
      } else {
        navigation.resolve({
          complete: false,
          totalMatches: 0,
          match: null,
          covered: [],
          before: 0
        })
      }
      return vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.queryByText('Chat search incomplete')).toBeNull()
    expect(screen.getByText(/^(\d of )?8( found)?$/)).toBeTruthy()
  }
)

describe('with the timeline drum', () => {
  const CHAT = 'chat-under-test'
  const PANE = 600
  const ROW = 100
  let frames: TimelineFrames

  /** One message a letter: `h` a person's, `b` a bot's reply. */
  const chatOf = (pattern: string): TimelineItem[] =>
    [...pattern].map((kind, index) => ({
      id: `m${index}`,
      rowId: `m${index}`,
      slotIndex: index,
      senderKey: kind === 'h' ? 'you' : 'agent',
      senderName: kind === 'h' ? 'You' : 'Reviewer',
      timestamp: null,
      text: `Message ${index}`,
      humanRequest: kind === 'h'
    }))

  function TimelineChat({
    items,
    transcript
  }: {
    items: readonly TimelineItem[]
    transcript: TimelineTranscript
  }) {
    const [isOpen, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const rootRef = useRef<HTMLDivElement>(null)
    const barRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const find = {
      isOpen,
      query,
      setQuery,
      rootRef,
      barRef,
      inputRef,
      close: () => setOpen(false),
      open: () => setOpen(true),
      onKeyDownCapture: noop,
      takeOpenFocus: () => false,
      isOpenedHere: () => true,
      revealMatch: noop,
      revealRow: noop
    }
    return (
      <TooltipProvider>
        <TimelineLinkProvider find={find} chatKey={CHAT}>
          <div ref={rootRef}>
            <TimelineDrum items={items} transcript={transcript} avatars={new Map()} />
            {isOpen ? <NativeChatFindBar isVisible find={find} /> : null}
          </div>
        </TimelineLinkProvider>
      </TooltipProvider>
    )
  }

  function mount(pattern: string): HTMLElement {
    const height = pattern.length * ROW
    const scroller = document.createElement('div')
    let top = height - PANE
    Object.defineProperties(scroller, {
      clientHeight: { value: PANE },
      scrollHeight: { value: height },
      scrollTop: {
        get: () => top,
        set: (next: number) => {
          top = Math.min(height - PANE, Math.max(0, next))
          scroller.dispatchEvent(new Event('scroll'))
        }
      }
    })
    const transcript: TimelineTranscript = {
      scroller: () => scroller,
      rowStarts: (items) => items.map(({ slotIndex }) => (slotIndex ?? 0) * ROW),
      scrollBy: (delta) => {
        scroller.scrollTop += delta
      },
      land: noop,
      flash: noop
    }
    render(<TimelineChat items={chatOf(pattern)} transcript={transcript} />)
    frames.settle()
    return scroller
  }

  const press = (name: string): void => {
    fireEvent.click(screen.getByRole('button', { name }))
    frames.settle()
  }
  const reading = (): string | null =>
    screen.getByRole('slider', { name: 'Chat timeline' }).getAttribute('aria-valuetext')

  beforeEach(() => {
    localStorage.clear()
    forgetMessageStarsForTest()
    frames = fakeTimelineFrames()
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(PANE)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it.each(['Close', 'All'])('finds a starred reply, then shows requests again on %s', (clear) => {
    toggleMessageStar(CHAT, 'm4')
    toggleMessageStar(CHAT, 'm16')
    const scroller = mount('hbb'.repeat(10))
    expect(reading()).toBe('Message 10 of 10, You: Message 27')

    press('Search and filter')
    // Open but blank, it still shows requests.
    expect(reading()).toBe('Message 10 of 10, You: Message 27')
    press('Starred')
    expect(screen.getByText('2 found')).toBeTruthy()
    press('Previous match')
    expect(screen.getByText('2 of 2')).toBeTruthy()
    press('Previous match')
    expect(screen.getByText('1 of 2')).toBeTruthy()
    expect(reading()).toBe('Message 5 of 30, Reviewer: Message 4')
    const landed = scroller.scrollTop

    press(clear)
    expect(reading()).toBe('Message 2 of 10, You: Message 3')
    expect(scroller.scrollTop).toBe(landed)
  })

  it.each([
    { requests: 0, pattern: 'bbbb' },
    { requests: 1, pattern: 'hbbb' },
    { requests: 2, pattern: 'hbhb' }
  ])('opens on Starred in a chat with $requests requests', ({ pattern }) => {
    toggleMessageStar(CHAT, 'm3')
    mount(pattern)
    expect(screen.queryByRole('slider')).toBeNull()

    press('Search and filter')
    press('Starred')
    press('Previous match')
    expect(screen.getByText('1 of 1')).toBeTruthy()
    expect(reading()).toBe('Message 4 of 4, Reviewer: Message 3')

    press('Close')
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.getByRole('button', { name: 'Search and filter' })).toBeTruthy()
  })
})
