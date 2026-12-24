// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DRUM_POOL_SIZE } from './timeline-drum-geometry'
import type { TimelineTranscript } from './timeline-drum-host'
import { fakeTimelineFrames, type TimelineFrames } from './timeline-frames.test-fixture'
import type { TimelineItem } from './timeline-item'
import { TimelineDrum } from './TimelineDrum'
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
      text: `Message ${index}`
    }
  })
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
    rowStarts: (items) => items.map((_, index) => index * ROW),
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
