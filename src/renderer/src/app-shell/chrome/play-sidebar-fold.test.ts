// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playSidebarFold } from './play-sidebar-fold'

type Played = { element: Element; frames: Keyframe[]; options: KeyframeAnimationOptions }

// A 1000px card beside a 56px rail; the open list takes 200 of it. The header leaves the strip 90px of room, and the
// first tab stands 10px past it, so its shoulder reaches the card's edge with the list 0.9 open.
const LIST = 200
const RADIUS = 14
const SQUARE_AT = 0.9

const played: Played[] = []
let progress = 0

function place(element: Element, left: number, top: number, width: number, height: number): void {
  element.getBoundingClientRect = () => new DOMRect(left, top, width, height)
}

const CHAT =
  '<div data-chat><div data-pane-side="start"></div><div data-pane-side="end"></div></div>'

function shell({
  firstTab = true,
  page = 'strips',
  pane = 'structured-agent-session'
}: { firstTab?: boolean; page?: string; pane?: string } = {}) {
  const tabs = `<div class="terminal-tab-strip"><div ${firstTab ? 'data-active-tab-slot' : ''}></div><div></div></div>`
  const room = '<div data-collapsed-header-room></div>'
  const row = `data-tab-strip-row style="--tab-strip-inset: 10px; --tab-surface-shoulder: 10px"`
  const frame = document.createElement('div')
  frame.innerHTML = `
    <div class="titlebar-left"><button aria-label="Toggle sidebar"></button><button aria-label="Go back"></button></div>
    <div data-left-column-list><div data-sidebar-content-shell></div></div>
    <div data-workspace-shell-content>
      <div data-shell-card-cap style="border-bottom-left-radius: ${RADIUS}px"></div>
      ${page === 'card' ? `<div class="titlebar">${room}<div data-contact-chat-tab-strip ${row}>${tabs}</div></div>` : ''}
      <div data-shell-page-frame="${page}"><div data-app-page-column>
        ${
          page === 'card'
            ? CHAT
            : `<div data-tab-group-strip-id="g">${room}<div ${row}><div data-tabs>${tabs}</div></div></div>
               <div data-retained-pane-host data-${pane}-overlay-tab-id="t">${CHAT}</div>`
        }
      </div></div>
    </div>`
  document.body.replaceChildren(frame)
  const find = (selector: string): Element => frame.querySelector(selector)!
  place(find('[data-sidebar-content-shell]'), 56, 40, LIST, 700)
  place(find('[data-workspace-shell-content]'), 56, 0, 1000, 700)
  place(find('[data-shell-card-cap]'), 56, 40, LIST, 660)
  place(find('.titlebar, [data-tab-group-strip-id]'), 56, 0, 1000, 40)
  place(find('[data-collapsed-header-room]'), 56, 0, 90, 40)
  place(find('[data-tabs], [data-contact-chat-tab-strip]'), 146, 0, 900, 40)
  place(find('[data-chat]'), 56, 40, 1000, 660)
  for (const pane of frame.querySelectorAll('[data-retained-pane-host]')) {
    place(pane, 56, 40, 1000, 660)
  }
  return { frame, find }
}

/** What one part was last told to draw. */
function framesOf(element: Element): Keyframe[] {
  return played.findLast((entry) => entry.element === element)!.frames
}

/** The radius a clip gives the top left corner. */
const clipCorner = (frame: Keyframe): number =>
  Number.parseFloat(String(frame.clipPath).split('round ')[1]!)

/** How far each frame carries a part from where the folded layout has it. */
const shifts = (frames: Keyframe[]): number[] =>
  frames.map((frame) =>
    Number.parseFloat(String(frame.translate ?? frame.transform).replace('translateX(', ''))
  )

const capCorners = (frames: Keyframe[]): number[] =>
  frames.map((frame) => Number.parseFloat(String(frame.borderTopLeftRadius)))

beforeEach(() => {
  played.length = 0
  progress = 0
  vi.spyOn(Element.prototype, 'checkVisibility').mockReturnValue(true)
  Element.prototype.animate = function (this: Element, frames, options) {
    if (!Array.isArray(frames) || typeof options !== 'object') {
      throw new Error('A fold plays lists of keyframes.')
    }
    played.push({ element: this, frames, options })
    const animation = { cancel: () => {}, effect: { getComputedTiming: () => ({ progress }) } }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fold uses only these members.
    return animation as unknown as Animation
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(Element.prototype, 'animate')
  document.body.replaceChildren()
})

it.each([true, false])('keeps every part on one main-thread clock (opening: %s)', (open) => {
  const { frame } = shell()
  playSidebarFold(frame, open, () => {})
  expect(played.length).toBeGreaterThan(5)
  const [first] = played
  for (const { frames, options } of played) {
    // Equal values would leave the part to the compositor.
    const clock = frames.map((stop) => stop.scrollMarginLeft)
    expect(new Set(clock).size).toBe(frames.length)
    expect(clock).toEqual(first!.frames.map((stop) => stop.scrollMarginLeft))
    expect(frames.map((stop) => stop.offset)).toEqual(first!.frames.map((stop) => stop.offset))
    expect(options).toMatchObject({ duration: 210, easing: first!.options.easing })
  }
})

it('moves the list, the card and what is on it, never the header above the list', () => {
  const { frame, find } = shell()
  playSidebarFold(frame, true, () => {})
  const moving = [find('[data-left-column-list]'), find('[data-workspace-shell-content]')]
  for (const { element } of played) {
    expect(moving.some((region) => region.contains(element))).toBe(true)
  }
})

it('squares the card, its cap and the chat together as the first tab reaches the corner', () => {
  const { frame, find } = shell()
  playSidebarFold(frame, true, () => {})
  const cap = framesOf(find('[data-shell-card-cap]'))
  expect(cap.map((stop) => stop.offset)).toEqual([0, SQUARE_AT, 1])
  // Round at rest, square when the shoulder arrives, and still square in the frame the open layout replaces.
  expect(capCorners(cap)).toEqual([RADIUS, 0, 0])
  expect(framesOf(find('[data-chat]')).map(clipCorner)).toEqual([RADIUS, 0, 0])
  // The tab's own left edge, less its shoulder, meets the card's edge at the same stop.
  const tabs = framesOf(find('[data-tabs]'))[1]!
  const tabLeft = 156 + Number.parseFloat(String(tabs.transform).slice('translateX('.length))
  expect(tabLeft - 10).toBeCloseTo(56 + LIST * SQUARE_AT)
})

it('starts a fold from the square corner the open layout had', () => {
  const { frame, find } = shell()
  playSidebarFold(frame, false, () => {})
  const cap = framesOf(find('[data-shell-card-cap]'))
  expect(capCorners(cap)).toEqual([0, 0, RADIUS])
  expect(cap[1]!.offset).toBeCloseTo(1 - SQUARE_AT)
  expect(framesOf(find('[data-chat]')).map(clipCorner)).toEqual([0, 0, RADIUS])
})

it('squares a contact or group page, which is the whole card', () => {
  const { frame, find } = shell({ page: 'card' })
  playSidebarFold(frame, true, () => {})
  expect(capCorners(framesOf(find('[data-shell-card-cap]')))).toEqual([RADIUS, 0, 0])
  expect(framesOf(find('[data-app-page-column]')).map(clipCorner)).toEqual([RADIUS, 0, 0])
})

it.each([
  { page: 'card', pane: '' },
  { page: 'strips', pane: 'structured-agent-session' },
  { page: 'strips', pane: 'room' }
])('keeps both ends of a chat header on the edges of the card ($page $pane)', (chat) => {
  const { frame, find } = shell(chat)
  const expectAnchored = (opens: number[]): void => {
    const page = shifts(framesOf(find('[data-chat]')))
    const start = shifts(framesOf(find('[data-pane-side="start"]')))
    const end = shifts(framesOf(find('[data-pane-side="end"]')))
    opens.forEach((open, index) => {
      // The text in the middle goes half the way of the card's left edge, which the start stays with.
      expect(page[index]).toBeCloseTo((LIST / 2) * open)
      expect(page[index]! + start[index]!).toBeCloseTo(LIST * open)
      expect(page[index]! + end[index]!).toBeCloseTo(0)
    })
  }
  const fold = playSidebarFold(frame, true, () => {})!
  expectAnchored([0, SQUARE_AT, 1])
  progress = 0.45
  fold.turn(false)
  expectAnchored([0.45, 0])
  playSidebarFold(frame, false, () => {})
  expectAnchored([1, SQUARE_AT, 0])
})

it.each([
  { layout: 'a title that fills its row', right: 952, top: 40, cut: LIST },
  { layout: 'a status with room to spare', right: 200, top: 40, cut: 0 },
  { layout: 'buttons on a row of their own', right: 952, top: 80, cut: 0 }
])('never draws the start of a header over its buttons ($layout)', ({ right, top, cut }) => {
  const { frame, find } = shell()
  const [start, end] = [find('[data-pane-side="start"]'), find('[data-pane-side="end"]')]
  find('[data-chat]').setAttribute('style', 'column-gap: 8px')
  place(start, 72, 40, right - 72, 30)
  place(end, 960, top, 80, 30)
  playSidebarFold(frame, true, () => {})
  const clip = framesOf(start).at(-1)!.clipPath
  expect(clip === undefined ? 0 : Number.parseFloat(String(clip).split(' ')[1]!)).toBeCloseTo(cut)
  expect(framesOf(end).at(-1)!.clipPath).toBeUndefined()
})

it('keeps the corner round when another tab is selected', () => {
  const { frame, find } = shell({ firstTab: false })
  playSidebarFold(frame, true, () => {})
  expect(capCorners(framesOf(find('[data-shell-card-cap]')))).toEqual([RADIUS, RADIUS])
  expect(framesOf(find('[data-chat]')).map(clipCorner)).toEqual([RADIUS, RADIUS])
})

it('turns back from the corner and the edge it has reached', () => {
  const { frame, find } = shell()
  const fold = playSidebarFold(frame, true, () => {})!
  progress = 0.45
  fold.turn(false)
  // Half way to square, so the way back has no turning point left.
  expect(capCorners(framesOf(find('[data-shell-card-cap]')))).toEqual([RADIUS / 2, RADIUS])
  expect(played.at(-1)!.options.duration).toBeCloseTo(210 * 0.45)

  progress = 0.5
  fold.turn(true)
  const cap = framesOf(find('[data-shell-card-cap]'))
  expect(capCorners(cap)).toEqual([RADIUS * 0.75, 0, 0])
  expect(cap[1]!.offset).toBeCloseTo((SQUARE_AT - 0.225) / (1 - 0.225))
})

it('ends at once when turned back before anything moved', () => {
  const { frame } = shell()
  const fold = playSidebarFold(frame, true, () => {})!
  played.length = 0
  fold.turn(false)
  for (const { frames, options } of played) {
    expect(options.duration).toBe(0)
    expect(frames.map((stop) => stop.offset)).toEqual([null, null])
    expect(JSON.stringify(frames)).not.toMatch(/NaN|Infinity/)
  }
})
