// @vitest-environment happy-dom
// An answer opens a line of folded updates wherever the reader is. The message being read keeps its place.
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatSlotKey } from '../../conversation/slots/native-chat-transcript-slot-selection'
import type { NativeChatTranscriptSlot } from '../../conversation/slots/native-chat-transcript-slots'
import { NativeChatToolRunMembers } from '../../tools/runs/NativeChatToolRunMembers'
import {
  NativeChatTranscriptScrollContext,
  useNativeChatToolRunScroll
} from '../scroll/native-chat-transcript-scroll-context'
import type { NativeChatTranscriptWindow } from './native-chat-transcript-window-types'
import { useNativeChatTranscriptWindow } from './use-native-chat-transcript-window'

const VIEW_PX = 400
const ROW_PX = 100
/** The folded updates: the sixth row, its line as tall as the rows around it. */
const FOLD = 5
const RUN_ROW_PX = 22

const message = (id: string): NativeChatMessage => ({
  id,
  role: 'system',
  source: 'transcript',
  timestamp: null,
  blocks: [{ type: 'text', text: id }]
})

const slots: NativeChatTranscriptSlot[] = Array.from({ length: 40 }, (_, index) => ({
  kind: 'message',
  message: message(`row-${index}`),
  updates: index === FOLD ? [message('first'), message('second')] : undefined,
  turnKey: undefined,
  activeTurnIsWorking: false,
  trailingRun: false,
  receipt: undefined,
  status: undefined,
  turnDiff: undefined,
  folded: false,
  drawsMessage: true,
  turnFolds: false,
  estimatedHeight: ROW_PX
}))
const members = Array.from({ length: 100 }, (_, index) => ({ key: `member-${index}` }))

let resized = new Map<Element, (entries: ResizeObserverEntry[]) => void>()
beforeEach(() => {
  resized = new Map()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly notify: (entries: ResizeObserverEntry[]) => void) {}
      observe(element: Element) {
        resized.set(element, this.notify)
      }
      unobserve(element: Element) {
        resized.delete(element)
      }
      disconnect() {}
    }
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mountChat() {
  const view: { current: NativeChatTranscriptWindow | null } = { current: null }
  const heights = new Map<number, number>()
  const height = (index: number): number => heights.get(index) ?? ROW_PX
  function Chat({ opened }: { opened: boolean }) {
    const scrollRef = useRef<HTMLDivElement | null>(null)
    const transcript = useNativeChatTranscriptWindow({
      scrollRef,
      slots,
      isVisible: true,
      revealIndex: -1,
      transcriptKey: 'chat'
    })
    view.current = transcript
    const scroll = useNativeChatToolRunScroll(scrollRef, true, transcript, {
      isFollowingEnd: () => false,
      readerLeavesEnd: () => {},
      scrollMessageToTop: () => {}
    })
    return (
      <NativeChatTranscriptScrollContext.Provider value={scroll}>
        <div ref={scrollRef} data-native-chat-scroll="">
          <div data-native-chat-window="">
            {transcript.virtualItems.map(({ index, key }) => (
              <div key={key} ref={transcript.measureRow} data-index={index} data-slot-row="">
                {opened && index === FOLD ? (
                  <NativeChatToolRunMembers
                    rows={members}
                    renderRow={({ key: id }) => id}
                    botUpdates
                  />
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </NativeChatTranscriptScrollContext.Provider>
    )
  }
  const root = (): HTMLElement => document.querySelector('[data-native-chat-scroll]')!
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW_PX)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.dataset.slotRow !== undefined) {
      return height(Number(this.dataset.index))
    }
    return this.dataset.nativeChatToolRunRow === undefined ? VIEW_PX : RUN_ROW_PX
  })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(
    () => view.current?.totalSize ?? 0
  )
  const foldTop = (): number => view.current!.readRowStart(FOLD) ?? 0
  // Only the opened run is placed by its box: from the top of its row.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const isRun = this.dataset.nativeChatToolRunMembers !== undefined
    return new DOMRect(0, isRun ? foldTop() - root().scrollTop : 0, 800, VIEW_PX)
  })
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, options?: unknown) {
    if (options && typeof options === 'object' && 'top' in options) {
      this.scrollTop = Number(options.top)
    }
  }
  const { rerender } = render(<Chat opened={false} />)
  return {
    root,
    open: () => rerender(<Chat opened />),
    readTo: (offset: number) =>
      act(() => {
        root().scrollTop = offset
        root().dispatchEvent(new Event('scroll'))
      }),
    grow: (index: number, to: number) =>
      act(() => {
        heights.set(index, to)
        const row = document.querySelector(`[data-slot-row][data-index="${index}"]`)!
        const box = [{ blockSize: to, inlineSize: 800 }]
        resized.get(row)!([
          {
            target: row,
            borderBoxSize: box,
            contentBoxSize: box,
            devicePixelContentBoxSize: box,
            contentRect: new DOMRect(0, 0, 800, to)
          }
        ])
      }),
    /** Where a message is in the view, from its top. */
    placeOf: (id: string): number =>
      view.current!.readRowStart(slots.findIndex((slot) => nativeChatSlotKey(slot) === id))! -
      root().scrollTop
  }
}

it.each([
  { how: 'scrolling up', from: 1020 },
  { how: 'scrolling down', from: 1000 }
])('keeps the message being read in place, $how, as updates above it open', ({ from }) => {
  const chat = mountChat()
  chat.readTo(0)
  chat.readTo(from)
  chat.readTo(1010)
  const place = chat.placeOf('row-11')
  expect(place).toBeGreaterThan(0)
  expect(place).toBeLessThan(VIEW_PX)
  chat.grow(FOLD, 2300)
  expect(chat.placeOf('row-11')).toBe(place)
  chat.grow(FOLD, 2464)
  expect(chat.placeOf('row-11')).toBe(place)
})

it('leaves the place of the reader to the chat as a run above them opens', () => {
  const chat = mountChat()
  chat.readTo(0)
  chat.readTo(1020)
  chat.readTo(1010)
  const place = chat.placeOf('row-11')
  // The run draws and measures its rows before the chat has measured the row they are in.
  chat.open()
  expect(document.querySelectorAll('[data-native-chat-tool-run-row]').length).toBeGreaterThan(20)
  expect(chat.root().scrollTop).toBe(1010)
  expect(chat.placeOf('row-11')).toBe(place)
  chat.grow(FOLD, 2300)
  expect(chat.placeOf('row-11')).toBe(place)
})
