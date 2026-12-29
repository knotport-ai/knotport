// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  DRUM_POOL_SIZE,
  DRUM_RADIUS_PX,
  DRUM_REST_BAR_OPACITY,
  DRUM_REST_BAR_WIDTH_PX,
  drumBar
} from './timeline-drum-geometry'
import { forgetMessageStarsForTest, toggleMessageStar } from './message-stars'
import type { TimelineTranscript } from './timeline-drum-host'
import { fakeTimelineFrames, type TimelineFrames } from './timeline-frames.test-fixture'
import type { TimelineFilter, TimelineItem } from './timeline-item'
import { TimelineDrum } from './TimelineDrum'
import { TIMELINE_DRUM_REST_DELAY_MS } from './timeline-drum-wake'
import { TimelineLink, TimelineLinkContext } from './timeline-link'

const PANE = 600
const ROW = 100
const NO_AVATARS = new Map()

function itemsOf(count: number, from = 0): TimelineItem[] {
  return Array.from({ length: count }, (_, at) => {
    const index = from + at
    return {
      id: `m${index}`,
      rowId: `m${index}`,
      slotIndex: index,
      senderKey: 'you',
      senderName: 'You',
      timestamp: null,
      text: `Message ${index}`,
      humanRequest: true
    }
  })
}

/** One message a letter: `h` a person's, `b` a bot's reply. */
function chatOf(pattern: string): TimelineItem[] {
  return itemsOf(pattern.length).map((item, index) =>
    pattern[index] === 'h'
      ? item
      : { ...item, senderKey: 'bot', senderName: 'Reviewer', humanRequest: false }
  )
}

/** A transcript of ROW-tall messages in a PANE-tall scroller. */
function fakeTranscript(count: number) {
  const scroller = document.createElement('div')
  let top = count * ROW - PANE
  const max = (): number => Math.max(0, count * ROW - PANE)
  Object.defineProperties(scroller, {
    clientHeight: { value: PANE },
    scrollHeight: { value: count * ROW },
    scrollTop: {
      get: () => top,
      set: (next: number) => {
        top = Math.min(max(), Math.max(0, next))
        scroller.dispatchEvent(new Event('scroll'))
      }
    }
  })
  const land = vi.fn<TimelineTranscript['land']>()
  const flash = vi.fn<TimelineTranscript['flash']>()
  const transcript: TimelineTranscript = {
    scroller: () => scroller,
    rowStarts: (items) =>
      items.map(({ slotIndex }) => (slotIndex === null ? null : slotIndex * ROW)),
    scrollBy: (delta) => {
      scroller.scrollTop += delta
    },
    land,
    flash
  }
  return { scroller, transcript, land, flash }
}

let frames: TimelineFrames
let reducedMotion = false

beforeEach(() => {
  frames = fakeTimelineFrames()
  reducedMotion = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reducedMotion && query.includes('reduce'),
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(PANE)
  // The slider: 40px wide, its axis 18px in from the right, centred on y = 0.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, -172, 40, 344)
  )
  HTMLElement.prototype.setPointerCapture = () => {}
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
})

const AXIS_X = 122
const slider = (): HTMLElement => screen.getByRole('slider', { name: 'Chat timeline' })
const valueNow = (): number => Number(slider().getAttribute('aria-valuenow'))
const drawnTicks = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-timeline-tick]')).filter(
    (tick) => Number(tick.style.opacity) > 0
  )
const preview = (): HTMLElement => document.querySelector<HTMLElement>('[data-timeline-preview]')!
const pointer = (type: 'Move' | 'Down' | 'Up', y: number, x = AXIS_X): void => {
  fireEvent[`pointer${type}`](slider(), {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX: x,
    clientY: y
  })
}

function mount(count: number) {
  const chat = fakeTranscript(count)
  const onRender = vi.fn()
  const ui = (items: readonly TimelineItem[]) => (
    <TooltipProvider>
      <Profiler id="drum" onRender={onRender}>
        <TimelineDrum items={items} transcript={chat.transcript} avatars={NO_AVATARS} />
      </Profiler>
    </TooltipProvider>
  )
  const view = render(ui(itemsOf(count)))
  return { ...chat, onRender, setItems: (items: TimelineItem[]) => view.rerender(ui(items)) }
}

describe('TimelineDrum', () => {
  it.each([3, 40, 5000])('draws %i messages with one fixed pool of ticks, then rests', (count) => {
    mount(count)
    expect(frames.settle()).toBeLessThan(120)
    expect(document.querySelectorAll('[data-timeline-tick]')).toHaveLength(DRUM_POOL_SIZE)
    expect(drawnTicks().length).toBeLessThanOrEqual(Math.min(count, DRUM_POOL_SIZE))
    expect(document.querySelector('[data-timeline-position]')?.textContent).toBe(String(count))
    expect(document.querySelector('[data-timeline-total]')?.textContent).toBe(String(count))
    expect(frames.pending()).toBe(0)
  })

  it('draws nothing for a chat too short to need a map', () => {
    mount(2)
    expect(document.querySelector('[data-timeline-drum]')).toBeNull()
  })

  it('scrubs the chat with the pointer and never renders React for a frame', () => {
    const { scroller, onRender, flash, land } = mount(200)
    frames.settle()
    onRender.mockClear()
    const from = scroller.scrollTop
    pointer('Move', 140)
    pointer('Down', 140)
    for (let y = 140; y >= 0; y -= 10) {
      pointer('Move', y)
      frames.step()
    }
    expect(scroller.scrollTop).toBeLessThan(from - 2000)
    expect(flash).not.toHaveBeenCalled()
    pointer('Up', 0)
    frames.settle()
    expect(flash).toHaveBeenCalledTimes(1)
    expect(land).toHaveBeenCalledTimes(1)
    expect(land.mock.calls[0]![0].id).toBe(`m${valueNow() - 1}`)
    expect(onRender).not.toHaveBeenCalled()
    expect(frames.pending()).toBe(0)
  })

  it('scrubs a quarter as far with the pointer pulled well left', () => {
    const travel = (x: number): number => {
      const { scroller } = mount(200)
      frames.settle()
      pointer('Down', 0)
      pointer('Move', -4, x)
      frames.settle()
      const from = scroller.scrollTop
      pointer('Move', -44, x)
      frames.settle()
      cleanup()
      return from - scroller.scrollTop
    }
    expect(travel(AXIS_X - 300) / travel(AXIS_X)).toBeCloseTo(0.25, 1)
  })

  it('previews the message under the pointer without moving the chat', () => {
    const { scroller } = mount(200)
    frames.settle()
    const from = scroller.scrollTop
    pointer('Move', 0)
    frames.settle()
    expect(preview().style.visibility).toBe('visible')
    expect(preview().textContent).toContain('Message 100')
    expect(scroller.scrollTop).toBe(from)
    expect(valueNow()).toBe(200)
    fireEvent.pointerLeave(slider())
    frames.settle()
    expect(preview().style.visibility).toBe('hidden')
    expect(document.querySelector('[data-timeline-position]')?.textContent).toBe('200')
  })

  it('follows the chat as the reader scrolls it', () => {
    const { scroller } = mount(200)
    frames.settle()
    scroller.scrollTop = 0
    frames.settle()
    expect(valueNow()).toBe(1)
    expect(document.querySelector('[data-timeline-position]')?.textContent).toBe('1')
  })

  it('works as a vertical slider from the keyboard', () => {
    mount(200)
    frames.settle()
    expect(slider().getAttribute('aria-orientation')).toBe('vertical')
    expect(slider().getAttribute('aria-valuemin')).toBe('1')
    expect(slider().getAttribute('aria-valuemax')).toBe('200')
    expect(slider().getAttribute('aria-valuetext')).toBe('Message 200 of 200, You: Message 199')
    const press = (key: string): number => {
      fireEvent.keyDown(slider(), { key })
      return valueNow()
    }
    expect(press('ArrowUp')).toBe(199)
    // Held keys keep stepping while the chat is still on its way.
    expect(press('ArrowUp')).toBe(198)
    expect(press('ArrowDown')).toBe(199)
    expect(press('PageUp')).toBe(189)
    expect(press('Home')).toBe(1)
    expect(press('PageDown')).toBe(11)
    expect(press('End')).toBe(200)
    frames.settle()
    expect(valueNow()).toBe(200)
  })

  it('scrolls the chat by the wheel over the drum', () => {
    const { scroller } = mount(200)
    frames.settle()
    const from = scroller.scrollTop
    fireEvent.wheel(slider(), { deltaY: -12 })
    expect(scroller.scrollTop).toBe(from - 12)
    fireEvent.wheel(slider(), { deltaY: -120 })
    expect(scroller.scrollTop).toBe(from - 12)
    frames.settle()
    expect(scroller.scrollTop).toBeCloseTo(from - 132, 0)
  })

  it('keeps the reader on their message when older history arrives above', () => {
    const { setItems } = mount(60)
    frames.settle()
    setItems(itemsOf(80, -20))
    expect(valueNow()).toBe(80)
    expect(slider().getAttribute('aria-valuetext')).toContain('Message 59')
  })

  it('opens where the reader is, without rolling in, under reduced motion', () => {
    reducedMotion = true
    const { scroller } = mount(200)
    frames.step()
    expect(document.querySelector('[data-timeline-position]')?.textContent).toBe('200')
    expect(frames.pending()).toBe(0)
    fireEvent.keyDown(slider(), { key: 'Home' })
    frames.step()
    expect(scroller.scrollTop).toBe(0)
  })

  it('brightens what a search keeps and dims the rest', () => {
    const { transcript } = fakeTranscript(20)
    const items = itemsOf(20)
    const link = new TimelineLink()
    render(
      <TooltipProvider>
        <TimelineLinkContext
          value={{
            link,
            chatKey: null,
            searchOpen: true,
            openSearch: vi.fn(),
            closeSearch: vi.fn()
          }}
        >
          <TimelineDrum items={items} transcript={transcript} avatars={NO_AVATARS} />
        </TimelineLinkContext>
      </TooltipProvider>
    )
    frames.settle()
    act(() => link.update({ search: { filter: 'all', query: 'Message 7' } }))
    frames.settle()
    const hits = document.querySelectorAll('[data-timeline-tick][data-tone="hit"]')
    expect(hits).toHaveLength(1)
    expect(document.querySelectorAll('[data-timeline-tick][data-tone="miss"]')).toHaveLength(19)
    expect(link.read().drum?.items).toBe(items)
  })
})

const CHAT = 'chat-under-test'
const searchButton = (): HTMLElement => screen.getByRole('button', { name: 'Search and filter' })
const total = (): string | null | undefined =>
  document.querySelector('[data-timeline-total]')?.textContent
/** The message the drum says is being read. */
const readingText = (): string => slider().getAttribute('aria-valuetext') ?? ''

/** A chat of these messages, its reader at the end, with its Find in chat driven by hand. */
function mountChat(pattern: string) {
  const chat = fakeTranscript(pattern.length)
  const link = new TimelineLink()
  const ui = (items: readonly TimelineItem[]) => (
    <TooltipProvider>
      <TimelineLinkContext
        value={{
          link,
          chatKey: CHAT,
          searchOpen: false,
          openSearch: vi.fn(),
          closeSearch: vi.fn()
        }}
      >
        <TimelineDrum items={items} transcript={chat.transcript} avatars={NO_AVATARS} />
      </TimelineLinkContext>
    </TooltipProvider>
  )
  const view = render(ui(chatOf(pattern)))
  frames.settle()
  return {
    ...chat,
    link,
    setItems: (items: readonly TimelineItem[]) => view.rerender(ui(items)),
    search: (filter: TimelineFilter, query = '') =>
      act(() => link.update({ search: { filter, query } })),
    clear: () => act(() => link.update({ search: { filter: 'all', query: '' } }))
  }
}

describe('TimelineDrum among replies', () => {
  beforeEach(() => {
    localStorage.clear()
    forgetMessageStarsForTest()
  })

  it('ticks, counts, previews and steps through only what people asked', () => {
    const { scroller, link } = mountChat('hbb'.repeat(10))
    // The tenth is the reader's own, under the bar.
    expect(drawnTicks()).toHaveLength(9)
    expect(total()).toBe('10')
    expect(slider().getAttribute('aria-valuemax')).toBe('10')
    expect(readingText()).toBe('Message 10 of 10, You: Message 27')
    expect(link.read().drum?.items.map(({ id }) => id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `m${index * 3}`)
    )

    fireEvent.keyDown(slider(), { key: 'ArrowUp' })
    frames.settle()
    expect(readingText()).toBe('Message 9 of 10, You: Message 24')
    expect(preview().textContent).toContain('Message 24')
    // Its row is on the reading line: as far down the pane as the reader is down the chat.
    expect(scroller.scrollTop).toBeCloseTo((2400 * (3000 - PANE)) / 3000, 0)

    // Every place under the pointer is a request's, whatever replies lie between.
    const seen = new Set<string>()
    for (let y = -160; y <= 160; y += 4) {
      pointer('Move', y)
      frames.settle()
      seen.add(preview().querySelector('p')!.textContent ?? '')
    }
    expect(seen.size).toBe(10)
    expect([...seen].every((text) => Number(text.replace('Message ', '')) % 3 === 0)).toBe(true)
  })

  it('stays on a request while the reader is in the replies to it', () => {
    const { scroller } = mountChat('hbbbbbbbbb'.repeat(4))
    scroller.scrollTop = 1500
    frames.settle()
    expect(readingText()).toBe('Message 2 of 4, You: Message 10')
  })

  it('brings every message in while a search asks for something, and only then', () => {
    const { link, search, clear } = mountChat('hbb'.repeat(10))
    // An open but blank search asks for nothing.
    search('all', '   ')
    expect(total()).toBe('10')

    search('all', 'message 28')
    frames.settle()
    expect(total()).toBe('30')
    expect(link.read().drum?.items).toHaveLength(30)
    expect(drawnTicks().filter(({ dataset }) => dataset.tone === 'hit')).toHaveLength(1)

    clear()
    frames.settle()
    expect(total()).toBe('10')
    expect(link.read().drum?.items).toHaveLength(10)
    expect(drawnTicks().every(({ dataset }) => dataset.tone === 'plain')).toBe(true)
  })

  it.each([
    { name: 'after it lands', settle: true },
    { name: 'while still on its way', settle: false }
  ])('goes to a starred reply, and back to its request when Find closes $name', ({ settle }) => {
    toggleMessageStar(CHAT, 'm13')
    const { scroller, link, search, clear, flash } = mountChat('hbb'.repeat(10))
    search('starred')
    frames.settle()
    expect(link.read().drum?.items[13]?.id).toBe('m13')
    act(() => link.read().drum?.jumpTo(13))
    frames.step()
    if (settle) {
      frames.settle()
    }
    expect(readingText()).toBe('Message 14 of 30, Reviewer: Message 13')

    clear()
    frames.settle()
    // The chat rests on the reply either way; the drum on the request it answers.
    expect(scroller.scrollTop).toBeCloseTo((1300 * (3000 - PANE)) / 3000, 0)
    expect(flash).toHaveBeenCalledTimes(1)
    expect(flash.mock.calls[0]![0].id).toBe('m13')
    expect(total()).toBe('10')
    expect(readingText()).toBe('Message 5 of 10, You: Message 12')
    expect(document.querySelector('[data-timeline-position]')?.textContent).toBe('5')

    fireEvent.keyDown(slider(), { key: 'ArrowDown' })
    frames.settle()
    expect(readingText()).toBe('Message 6 of 10, You: Message 15')
  })

  it('lands a drag where it is when its ticks change under it', () => {
    const { scroller, search } = mountChat('hbb'.repeat(10))
    pointer('Down', 60)
    pointer('Move', 20)
    frames.settle()
    const dragged = preview().querySelector('p')!.textContent
    search('all', 'message')
    frames.settle()
    expect(readingText()).toContain(dragged)
    const landed = scroller.scrollTop
    // The button coming up later has nothing left to let go of.
    pointer('Up', 20)
    frames.settle()
    expect(scroller.scrollTop).toBe(landed)
    expect(readingText()).toContain(dragged)
  })

  it.each([
    { requests: 0, pattern: 'bbbbb' },
    { requests: 1, pattern: 'hbbbb' },
    { requests: 2, pattern: 'hbbhb' }
  ])('keeps its search button without ticks for $requests requests', ({ pattern }) => {
    const { link, search, clear } = mountChat(pattern)
    const ticks = (): HTMLElement =>
      document
        .querySelector<HTMLElement>('[data-timeline-tick]')!
        .closest<HTMLElement>('[style*="right"]')!
    const expectOnlyButton = (): void => {
      expect(screen.queryByRole('slider')).toBeNull()
      expect(ticks().hidden).toBe(true)
      expect(preview().style.visibility).not.toBe('visible')
      expect(searchButton().hidden).toBe(false)
      expect(link.read().drum?.cap).toBe(searchButton())
    }
    expectOnlyButton()

    search('starred')
    frames.settle()
    expect(ticks().hidden).toBe(false)
    expect(slider().getAttribute('aria-valuemax')).toBe('5')
    expect(total()).toBe('5')

    // With the pointer still on the drum, its preview goes with the ticks.
    pointer('Move', 0)
    frames.settle()
    expect(preview().style.visibility).toBe('visible')
    clear()
    frames.settle()
    expectOnlyButton()
  })

  it('finishes a jump to a starred reply though its ticks go away', () => {
    toggleMessageStar(CHAT, 'm4')
    const { scroller, link, search, clear } = mountChat(`hbbbb${'b'.repeat(15)}`)
    search('starred')
    frames.settle()
    act(() => link.read().drum?.jumpTo(4))
    frames.step()
    clear()
    frames.settle()
    expect(scroller.scrollTop).toBeCloseTo((400 * (2000 - PANE)) / 2000, 0)
  })

  it('draws its ticks from the third request on', () => {
    const { setItems } = mountChat('hbhb')
    expect(screen.queryByRole('slider')).toBeNull()
    setItems(chatOf('hbhbh'))
    frames.settle()
    expect(total()).toBe('3')
    expect(readingText()).toBe('Message 3 of 3, You: Message 4')
  })

  it('goes to a first request that replies stand above', () => {
    const { scroller } = mountChat(`${'b'.repeat(12)}hbbhbbhbb`)
    fireEvent.keyDown(slider(), { key: 'Home' })
    frames.settle()
    expect(readingText()).toBe('Message 1 of 3, You: Message 12')
    expect(scroller.scrollTop).toBeCloseTo((1200 * (2100 - PANE)) / 2100, 0)
  })
})

const DRUM_CSS = readFileSync(join(import.meta.dirname, 'timeline-drum.css'), 'utf8')
const drum = (): HTMLElement => document.querySelector<HTMLElement>('[data-timeline-drum]')!
const rail = (): HTMLElement => document.querySelector<HTMLElement>('[data-timeline-rail]')!
const cap = (): HTMLElement => screen.getByRole('button', { name: 'Search and filter' })
const counts = (): HTMLElement[] =>
  ['[data-timeline-position]', '[data-timeline-total]'].map((selector) =>
    document.querySelector<HTMLElement>(selector)!
  )
const awake = (): boolean => drum().hasAttribute('data-awake')
/** The reader's own tick: its width in px and its opacity. */
const barLook = (): { width: number; opacity: number } => {
  const bar = document.querySelector<HTMLElement>('[data-timeline-bar]')!
  const scaleX = Number(/scale\(([\d.]+),/.exec(bar.style.transform)?.[1])
  return { width: Math.round(scaleX * 24 * 10) / 10, opacity: Number(bar.style.opacity) }
}
const widestTick = (): number =>
  Math.max(
    ...drawnTicks().map((tick) => Number(/scale\(([\d.]+),/.exec(tick.style.transform)?.[1]) * 15)
  )
/** What the stylesheet shows of the search button and the counts. */
const chrome = (): string[] =>
  [cap(), ...counts()].map((node) => {
    const style = getComputedStyle(node)
    return `${style.opacity}/${style.pointerEvents === 'none' ? 'inert' : 'live'}`
  })
const RESTING_BAR = { width: DRUM_REST_BAR_WIDTH_PX, opacity: DRUM_REST_BAR_OPACITY }
/** The full bar where the reader is, at the end of the chat. */
const AWAKE_BAR = {
  width: Math.round(drumBar(199, 200, DRUM_RADIUS_PX, 1).scaleX * 24 * 10) / 10,
  opacity: 1
}

function mountInChat(count: number, searchOpen = false) {
  const chat = fakeTranscript(count)
  const onRender = vi.fn()
  const ui = (open: boolean) => (
    <TooltipProvider>
      <TimelineLinkContext
        value={{
          link: new TimelineLink(),
          chatKey: null,
          searchOpen: open,
          openSearch: vi.fn(),
          closeSearch: vi.fn()
        }}
      >
        <Profiler id="drum" onRender={onRender}>
          <TimelineDrum items={itemsOf(count)} transcript={chat.transcript} avatars={NO_AVATARS} />
        </Profiler>
      </TimelineLinkContext>
    </TooltipProvider>
  )
  const view = render(ui(searchOpen))
  return { ...chat, onRender, setSearchOpen: (open: boolean) => view.rerender(ui(open)) }
}

describe('TimelineDrum at rest and awake', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const style = document.createElement('style')
    style.dataset.drumTest = ''
    style.textContent = DRUM_CSS
    document.head.append(style)
  })

  afterEach(() => {
    vi.useRealTimers()
    document.head.querySelector('style[data-drum-test]')?.remove()
  })

  const rest = (): void => {
    act(() => vi.advanceTimersByTime(TIMELINE_DRUM_REST_DELAY_MS))
    frames.settle()
  }

  it('rests as a quiet strip of short ticks, with no search button or counts', () => {
    mountInChat(200)
    frames.settle()
    expect(awake()).toBe(false)
    expect(chrome()).toEqual(['0/inert', '0/live', '0/live'])
    expect(widestTick()).toBeCloseTo(9, 1)
    expect(barLook()).toEqual(RESTING_BAR)
    // Hidden, never gone: Find in chat still hangs from the button.
    expect(cap().hidden).toBe(false)
    expect(frames.pending()).toBe(0)
  })

  it('wakes the full drum from anywhere on the rail, then rests a moment after it leaves', () => {
    const { onRender } = mountInChat(200)
    frames.settle()
    onRender.mockClear()
    fireEvent.pointerEnter(rail())
    expect(awake()).toBe(true)
    expect(chrome()).toEqual(['1/live', '1/live', '1/live'])
    const ran = frames.settle()
    expect(ran).toBeGreaterThan(6)
    expect(ran).toBeLessThanOrEqual(24)
    expect(widestTick()).toBeCloseTo(15, 0)
    expect(barLook()).toEqual(AWAKE_BAR)

    // Slipping off and straight back does not flicker it.
    fireEvent.pointerLeave(rail())
    act(() => vi.advanceTimersByTime(TIMELINE_DRUM_REST_DELAY_MS - 40))
    expect(awake()).toBe(true)
    fireEvent.pointerEnter(rail())
    act(() => vi.advanceTimersByTime(TIMELINE_DRUM_REST_DELAY_MS * 4))
    expect(awake()).toBe(true)
    expect(frames.pending()).toBe(0)

    fireEvent.pointerLeave(rail())
    act(() => vi.advanceTimersByTime(TIMELINE_DRUM_REST_DELAY_MS - 1))
    expect(awake()).toBe(true)
    // Waiting to rest asks for no frames.
    expect(frames.pending()).toBe(0)
    rest()
    expect(awake()).toBe(false)
    expect(barLook()).toEqual(RESTING_BAR)
    expect(frames.pending()).toBe(0)
    expect(onRender).not.toHaveBeenCalled()
  })

  it('stays awake through a drag that strays off the rail', () => {
    HTMLElement.prototype.setPointerCapture = function capture(this: HTMLElement) {
      this.dispatchEvent(new PointerEvent('gotpointercapture', { bubbles: true }))
    }
    mountInChat(200)
    frames.settle()
    fireEvent.pointerEnter(rail())
    pointer('Down', 40)
    fireEvent.pointerLeave(rail())
    pointer('Move', -40)
    act(() => vi.advanceTimersByTime(1000))
    expect(awake()).toBe(true)
    pointer('Up', -40)
    fireEvent.lostPointerCapture(slider())
    rest()
    expect(awake()).toBe(false)
  })

  it('wakes for keyboard focus inside it', () => {
    mountInChat(200)
    frames.settle()
    act(() => slider().focus())
    expect(awake()).toBe(true)
    act(() => cap().focus())
    rest()
    expect(awake()).toBe(true)
    act(() => cap().blur())
    rest()
    expect(awake()).toBe(false)
  })

  it('opens Find in chat on a drum that is awake, and rests once it closes', () => {
    const { setSearchOpen } = mountInChat(200)
    frames.settle()
    setSearchOpen(true)
    expect(awake()).toBe(true)
    expect(chrome()[0]).toBe('1/live')
    setSearchOpen(false)
    rest()
    expect(awake()).toBe(false)
    cleanup()
    mountInChat(200, true)
    expect(awake()).toBe(true)
  })

  it('moves nothing around it between rest and awake', () => {
    mountInChat(200)
    frames.settle()
    const boxes = (): (string | null)[] =>
      [drum(), rail(), slider(), cap(), ...counts()].map((node) => node.getAttribute('style'))
    const resting = boxes()
    fireEvent.pointerEnter(rail())
    frames.settle()
    expect(boxes()).toEqual(resting)
    expect(rail().style.width).toBe('40px')
  })

  it('swaps at once under reduced motion', () => {
    reducedMotion = true
    mountInChat(200)
    frames.settle()
    fireEvent.pointerEnter(rail())
    expect(frames.settle()).toBe(1)
    expect(barLook()).toEqual(AWAKE_BAR)
    fireEvent.pointerLeave(rail())
    act(() => vi.advanceTimersByTime(TIMELINE_DRUM_REST_DELAY_MS))
    expect(frames.settle()).toBe(1)
    expect(barLook()).toEqual(RESTING_BAR)
  })
})
