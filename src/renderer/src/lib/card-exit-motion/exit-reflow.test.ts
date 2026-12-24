// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EXIT_ITEM_ATTR, ReflowField } from './exit-reflow'
import { EVERYDAY_TEMPO, REDUCED_TEMPO } from './exit-tempo'

const ROW = 40
const FRAME = 1000 / 60

/** Layout positions by element; the visual rect adds its own translate and the scroller's scroll. */
const layout = new Map<Element, { x: number; y: number }>()

function translateOf(el: HTMLElement): { x: number; y: number } {
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform)
  return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 }
}

function makeList(count: number): { scroller: HTMLElement; cards: HTMLElement[] } {
  const scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  const cards = Array.from({ length: count }, (_, index) => {
    const card = document.createElement('div')
    card.setAttribute(EXIT_ITEM_ATTR, 'card')
    layout.set(card, { x: 0, y: index * ROW })
    scroller.append(card)
    return card
  })
  document.body.append(scroller)
  return { scroller, cards }
}

/** The list drops `gone`: every card below it moves up one row at once. */
function drop(cards: HTMLElement[], gone: HTMLElement): void {
  const index = cards.indexOf(gone)
  gone.remove()
  for (const card of cards.slice(index + 1)) {
    const at = layout.get(card)!
    layout.set(card, { x: at.x, y: at.y - ROW })
  }
}

function run(field: ReflowField, from: number, to: number, tempo = EVERYDAY_TEMPO): number {
  let now = from
  while (now < to) {
    now += FRAME
    field.measure(now)
    field.step(now, FRAME / 1000, tempo.spring, tempo.nudge)
  }
  return now
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const at = layout.get(this) ?? { x: 0, y: 0 }
    const moved = translateOf(this)
    const scroll = this.parentElement?.scrollTop ?? 0
    return new DOMRect(at.x + moved.x, at.y + moved.y - scroll, 300, ROW - 4)
  })
})

afterEach(() => {
  layout.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

it('holds the cards below a closed card in place, then springs them up and lets go', () => {
  const { scroller, cards } = makeList(4)
  const field = new ReflowField()
  field.track(scroller)
  const start = 1000
  field.holdShiftsUntil(start + 250)
  drop(cards, cards[1]!)

  run(field, start, start + 200)
  // Still waiting for the exit's reflow time: the gap is held open.
  expect(translateOf(cards[2]!).y).toBeCloseTo(ROW, 1)
  expect(translateOf(cards[3]!).y).toBeCloseTo(ROW, 1)
  expect(cards[0]!.style.transform).toBe('')

  run(field, start + 200, start + 400)
  const midway = translateOf(cards[2]!).y
  expect(midway).toBeGreaterThan(0)
  expect(midway).toBeLessThan(ROW)

  run(field, start + 400, start + 2000)
  expect(field.resting()).toBe(true)
  expect(cards[2]!.style.transform).toBe('')
  expect(cards[3]!.style.transform).toBe('')
})

it('closes the gap without overshoot under reduced motion', () => {
  const { scroller, cards } = makeList(3)
  const field = new ReflowField()
  field.track(scroller)
  field.holdShiftsUntil(0)
  drop(cards, cards[0]!)
  let now = 0
  let lowest = Infinity
  while (now < 1500) {
    now = run(field, now, now + FRAME, REDUCED_TEMPO)
    lowest = Math.min(lowest, translateOf(cards[1]!).y)
  }
  expect(lowest).toBeGreaterThanOrEqual(0)
  expect(field.resting()).toBe(true)
})

it('adds up consecutive closes, so a card already moving keeps going', () => {
  const { scroller, cards } = makeList(4)
  const field = new ReflowField()
  field.track(scroller)
  field.holdShiftsUntil(250)
  drop(cards, cards[0]!)
  let now = run(field, 0, 100)
  field.holdShiftsUntil(now + 250)
  drop(cards, cards[1]!)
  now = run(field, now, now + 50)
  // Two rows to make up for the last card, both still held.
  expect(translateOf(cards[3]!).y).toBeCloseTo(ROW * 2, 1)
  run(field, now, now + 2500)
  expect(field.resting()).toBe(true)
  expect(cards[3]!.style.transform).toBe('')
})

it('never mistakes a scroll for a layout shift', () => {
  const { scroller, cards } = makeList(3)
  const field = new ReflowField()
  field.track(scroller)
  scroller.scrollTop = 30
  run(field, 0, 100)
  expect(cards.every((card) => card.style.transform === '')).toBe(true)
  expect(field.resting()).toBe(true)
})

it('clears every transform it wrote when told to stop', () => {
  const { scroller, cards } = makeList(3)
  const field = new ReflowField()
  field.track(scroller)
  field.holdShiftsUntil(10_000)
  drop(cards, cards[0]!)
  run(field, 0, 100)
  expect(cards[1]!.style.transform).not.toBe('')
  field.clear()
  expect(cards[1]!.style.transform).toBe('')
  expect(field.cardsIn(scroller)).toEqual([])
})

it('moves the sections after a list together with its cards, never ahead of them', () => {
  const scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  const list = document.createElement('div')
  const cards = [0, 1, 2].map((index) => {
    const card = document.createElement('div')
    card.setAttribute(EXIT_ITEM_ATTR, 'card')
    layout.set(card, { x: 0, y: index * ROW })
    list.append(card)
    return card
  })
  const after = document.createElement('section')
  layout.set(after, { x: 0, y: 3 * ROW })
  const floating = document.createElement('div')
  floating.style.position = 'fixed'
  scroller.append(list, after, floating)
  document.body.append(scroller)
  const field = new ReflowField()
  field.track(list)
  field.holdShiftsUntil(250)
  drop(cards, cards[0]!)
  layout.set(after, { x: 0, y: 2 * ROW })

  run(field, 0, 200)
  expect(translateOf(cards[2]!).y).toBeCloseTo(ROW, 1)
  expect(translateOf(after).y).toBeCloseTo(ROW, 1)
  expect(floating.style.transform).toBe('')
  run(field, 200, 2500)
  expect(field.resting()).toBe(true)
  expect(after.style.transform).toBe('')
})
