// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  takePointerOff
} from '@/components/ui/text-overflow.test-fixture'
import { LazyTooltip } from '@/components/ui/lazy-tooltip'
import { TooltipContent, TooltipProvider } from '@/components/ui/tooltip'
import { installWebPreloadApi } from '@/web/web-preload-api'
import * as itemOpen from './bot-item-open'
import type { ChatNeedsYouEntry } from './chat-needs-you'
import { PendingDecisionPill } from './PendingDecisionPill'
import { coordinatorBot } from './shared-task.test-fixture'

const SHORT = 'Pick the release channel'
const LONG = 'Choose between one shared export queue and one per workspace before the pilot'
const LONGER = 'Confirm the retry limit for uploads that stall on a slow connection'

function entry(
  number: number,
  title: string,
  rest: Partial<ChatNeedsYouEntry> = {}
): ChatNeedsYouEntry {
  return {
    key: `item-${number}`,
    ask: `ask-${number}`,
    number,
    title,
    intent: 'decision',
    delivery: false,
    from: null,
    open: { kind: 'item', bot: coordinatorBot, uid: `uid-${number}` },
    ...rest
  }
}

const ENTRIES = [
  entry(131, SHORT),
  entry(128, LONG),
  entry(127, LONGER, { from: 'Specialist' }),
  entry(96, 'Onboarding copy refresh', { intent: 'verify', delivery: true }),
  entry(94, 'Rename the export folder', { intent: null })
]

installWebPreloadApi()

beforeEach(() => {
  vi.useFakeTimers()
  stubLabelBox({ width: 370, lines: 1 })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function openList(): HTMLElement {
  render(
    <TooltipProvider>
      <PendingDecisionPill entries={ENTRIES} />
      <LazyTooltip content={<TooltipContent>Unrelated</TooltipContent>}>
        <span>Elsewhere</span>
      </LazyTooltip>
    </TooltipProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: '5 needs you Review' }))
  return screen.getByRole('dialog', { name: '5 needs you' })
}

const title = (text: string) => (): HTMLElement =>
  screen.getByText(text, { selector: '[data-slot="fade-text"]' })
function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

it('is 460px wide, and never wider than the window leaves room for', () => {
  const list = openList()
  expect([...list.classList]).toEqual(
    expect.arrayContaining([
      'w-[min(460px,calc(100vw-32px))]',
      'max-w-(--radix-popover-content-available-width)',
      'knotport-popover-glass'
    ])
  )
  expect(list.className).not.toMatch(/(?:^|\s)w-80(?:\s|$)/)
})

it('draws the hand once for each group and a small dot on each row', () => {
  const list = openList()
  const groups = within(list).getAllByRole('group')
  expect(groups).toHaveLength(3)
  for (const group of groups) {
    const hands = group.querySelectorAll('[data-bot-item-status="needs_you"]')
    expect(hands).toHaveLength(1)
    expect(hands[0]!.closest('[data-needs-you-group]')).not.toBeNull()
    expect(hands[0]!.getAttribute('aria-hidden')).toBe('true')
  }
  const rows = within(list).getAllByRole('button')
  expect(rows).toHaveLength(ENTRIES.length)
  for (const row of rows) {
    expect(row.querySelector('svg')).toBeNull()
    const dots = row.querySelectorAll('[aria-hidden].size-1\\.5.rounded-full.bg-status-dot-warning')
    expect(dots).toHaveLength(1)
  }
})

it('fades only the titles that are too long, with no ellipsis on a row', () => {
  const list = openList()
  expect(title(SHORT)().hasAttribute('data-overflow')).toBe(false)
  expect(title(LONG)().dataset.overflow).toBe('true')
  expect(title(LONG)().style.getPropertyValue('--fade-width')).toBe('32px')
  for (const row of within(list).getAllByRole('button')) {
    expect(row.querySelector('.truncate')).toBeNull()
  }
})

it('keeps nearly half the row for a title beside a tag, and numbers in even digits', () => {
  openList()
  const row = title(LONGER)().closest('button')!
  expect(row.textContent).toBe(`#127${LONGER}Specialist`)
  expect(title(LONGER)().classList.contains('min-w-[45%]')).toBe(true)
  const tag = title('Specialist')()
  // The tag gives way first: both it and its box may shrink.
  for (const node of [tag, tag.parentElement!]) {
    expect(node.classList.contains('min-w-0')).toBe(true)
    expect(node.classList.contains('shrink-0')).toBe(false)
  }
  expect(within(row).getByText('#127').classList.contains('tabular-nums')).toBe(true)
})

it('shows a cut-off title whole on hover, at once from one row to the next, and no other', () => {
  openList()
  expect(document.querySelector('[data-slot="tooltip-trigger"]')).toBeNull()
  restPointerOn(title(SHORT))
  wait(1000)
  expect(openTooltips()).toEqual([])
  takePointerOff(title(SHORT)())

  restPointerOn(title(LONG))
  wait(399)
  expect(openTooltips()).toEqual([])
  wait(1)
  expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
  takePointerOff(title(LONG)())
  restPointerOn(title(LONGER))
  expect(openTooltips()).toEqual([{ text: LONGER, state: 'instant-open' }])
})

it('opens the item from a row whose title is showing whole', () => {
  const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  openList()
  restPointerOn(title(LONG))
  wait(400)
  const label = title(LONG)()
  fireEvent.pointerDown(label)
  fireEvent.click(label)
  expect(openItem).toHaveBeenCalledExactlyOnceWith(coordinatorBot, 'uid-128')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(openTooltips()).toEqual([])
})

it('keeps each row one stop for the keyboard, named by its whole title', () => {
  const list = openList()
  const rows = within(list).getAllByRole('button')
  expect(document.activeElement).toBe(rows[0])
  expect(list.querySelectorAll('[tabindex]')).toHaveLength(0)
  const long = within(list).getByRole('button', { name: `#128 ${LONG}` })
  act(() => long.focus())
  restPointerOn(title(LONG))
  // Hovering mounts the title again, not the row that holds the focus.
  expect(document.activeElement).toBe(long)
  expect(long.isConnected).toBe(true)
})

it.each([
  ['with no title showing', false],
  ['while a title is showing whole', true]
])('closes on one Escape %s', (_name, showing) => {
  const list = openList()
  if (showing) {
    restPointerOn(title(LONG))
    wait(400)
  }
  expect(openTooltips()).toHaveLength(showing ? 1 : 0)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(openTooltips()).toEqual([])
  expect(list.isConnected).toBe(false)
})

describe.each([
  ['isComposing', { isComposing: true }],
  ['keyCode 229', { keyCode: 229 }]
])('an Escape that belongs to the input method (%s)', (_name, owned) => {
  it.each([
    ['with no title showing', false],
    ['while a title is showing whole', true]
  ])('leaves the list open %s, and the next one closes it', (_when, showing) => {
    const list = openList()
    if (showing) {
      restPointerOn(title(LONG))
      wait(400)
      expect(openTooltips()).toHaveLength(1)
    }
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', ...owned })
    expect(list.isConnected).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(list.isConnected).toBe(false)
  })
})

it('stays open for an Escape that closes a tooltip outside the list', () => {
  const list = openList()
  restPointerOn(() => screen.getByText('Elsewhere', { selector: 'span' }))
  wait(400)
  expect(openTooltips()).toEqual([{ text: 'Unrelated', state: 'delayed-open' }])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(openTooltips().filter((tip) => tip.state !== 'closed')).toEqual([])
  expect(list.isConnected).toBe(true)
})
