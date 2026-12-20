// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeChatLinkClickContext } from '@/components/native-chat/links/actions/native-chat-link-click-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemLinkChips } from './BotItemLinkChips'
import {
  computeVisibleLinkChipLayout,
  DEFAULT_LINK_CHIP_GAP_PX,
  MIN_TRUNCATED_CHIP_WIDTH_PX
} from './bot-item-link-chip-layout'

vi.mock('../use-bot-activity', () => ({
  useBotActivity: () => ({
    workers: [],
    inProgress: [],
    completed: [],
    automations: [],
    waits: []
  })
}))

const SAMPLE_LINKS: BotItemLinkView[] = [
  {
    kind: 'url',
    ref: 'https://github.com/acme/app/issues/115',
    issue: { title: 'Stabilize chat scroll anchor', state: 'open' }
  },
  {
    kind: 'pr',
    ref: 'acme/app#116',
    pr: {
      shown: true,
      ref: 'acme/app#116',
      number: 116,
      url: 'https://github.com/acme/app/pull/116',
      state: 'open',
      checks: 'success',
      review: null,
      title: 'Fix task link jump during message processing',
      checkedAt: 1_700_000_000_000
    }
  },
  {
    kind: 'dispatch',
    ref: 'ctx_repro',
    latest: null,
    title: 'Reproduce chat task link jump and record side-by-side verification',
    state: 'completed',
    host: null,
    startedAt: 1_700_000_000_000,
    settledAt: 1_700_000_120_000,
    report: { subject: 'Recorded reproduction video.', body: null },
    pr: null
  },
  {
    kind: 'url',
    ref: 'https://docs.example.com/engineering/scroll-anchor-guide'
  }
]

type MockResizeObserverEntry = {
  instance: ResizeObserver
  callback: ResizeObserverCallback
  elements: Set<Element>
}

let resizeObservers: MockResizeObserverEntry[] = []

class MockResizeObserver implements ResizeObserver {
  private readonly entry: MockResizeObserverEntry

  constructor(callback: ResizeObserverCallback) {
    this.entry = { instance: this, callback, elements: new Set() }
    resizeObservers.push(this.entry)
  }

  observe(target: Element): void {
    this.entry.elements.add(target)
  }

  unobserve(target: Element): void {
    this.entry.elements.delete(target)
  }

  disconnect(): void {
    this.entry.elements.clear()
  }
}

function triggerAllResizeObservers(): void {
  for (const observer of resizeObservers) {
    if (observer.elements.size > 0) {
      observer.callback([], observer.instance)
    }
  }
}

function setMockWidth(element: Element, width: number): void {
  Object.defineProperty(element, 'clientWidth', {
    configurable: true,
    get: () => width
  })
  const rect: DOMRect = {
    width,
    height: 24,
    top: 0,
    left: 0,
    right: width,
    bottom: 24,
    x: 0,
    y: 0,
    toJSON: () => ({})
  }
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect
  })
}

function mockRowAndChipWidths(
  container: HTMLElement,
  rowWidth: number,
  chipWidths: readonly number[],
  overflowPillWidth = 34
): void {
  const row = container.querySelector<HTMLElement>('[data-bot-item-links-row]')
  if (!row) {
    throw new Error('Missing links row')
  }
  setMockWidth(row, rowWidth)
  const items = Array.from(row.querySelectorAll<HTMLElement>('ul > li'))
  items.forEach((item, index) => {
    setMockWidth(item, chipWidths[index] ?? 100)
  })
  const probe = row.querySelector<HTMLElement>('span[aria-hidden="true"]')
  if (probe) {
    setMockWidth(probe, overflowPillWidth)
  }
}

describe('computeVisibleLinkChipLayout', () => {
  it('shows all chips with no overflow pill when everything fits on one row', () => {
    const result = computeVisibleLinkChipLayout({
      containerWidth: 500,
      chipWidths: [96, 86, 200],
      totalCount: 3,
      overflowPillWidth: 34,
      gap: DEFAULT_LINK_CHIP_GAP_PX
    })
    expect(result).toEqual({ shown: 3, overflowCount: 0, truncateLast: false })
  })

  it('truncates a single long link cleanly without showing +1', () => {
    const result = computeVisibleLinkChipLayout({
      containerWidth: 180,
      chipWidths: [240],
      totalCount: 1,
      overflowPillWidth: 34,
      gap: DEFAULT_LINK_CHIP_GAP_PX
    })
    expect(result).toEqual({ shown: 1, overflowCount: 0, truncateLast: true })
  })

  it('keeps the final link visible and truncated when it has legible width and no more links follow', () => {
    const result = computeVisibleLinkChipLayout({
      containerWidth: 360,
      chipWidths: [96, 86, 240],
      totalCount: 3,
      overflowPillWidth: 34,
      gap: DEFAULT_LINK_CHIP_GAP_PX
    })
    expect(result).toEqual({ shown: 3, overflowCount: 0, truncateLast: true })
  })

  it('reserves right-side space for +N and truncates the last visible chip cleanly when legible', () => {
    // Container 360px - 34px pill - 4px gap = 322px available.
    // 96 + 4 + 86 = 186px used -> 132px remaining >= MIN_TRUNCATED_CHIP_WIDTH_PX (116px) -> 3rd truncates, +1 hidden.
    const result = computeVisibleLinkChipLayout({
      containerWidth: 360,
      chipWidths: [96, 86, 240, 120],
      totalCount: 4,
      overflowPillWidth: 34,
      gap: DEFAULT_LINK_CHIP_GAP_PX
    })
    expect(result).toEqual({ shown: 3, overflowCount: 1, truncateLast: true })
  })

  it('moves the trailing chip into +N when remaining width is too narrow to truncate legibly', () => {
    // Available = 280 - 34 - 4 = 242px. 96 + 4 + 86 = 186px used -> 52px remaining < 116px.
    const result = computeVisibleLinkChipLayout({
      containerWidth: 280,
      chipWidths: [96, 86, 240, 120],
      totalCount: 4,
      overflowPillWidth: 34,
      gap: DEFAULT_LINK_CHIP_GAP_PX,
      minTruncatedChipWidth: MIN_TRUNCATED_CHIP_WIDTH_PX
    })
    expect(result).toEqual({ shown: 2, overflowCount: 2, truncateLast: false })
  })

  it('reports remaining paginated links in overflowCount when totalCount exceeds rendered chips', () => {
    const result = computeVisibleLinkChipLayout({
      containerWidth: 900,
      chipWidths: [100, 100, 100],
      totalCount: 53,
      overflowPillWidth: 44,
      gap: DEFAULT_LINK_CHIP_GAP_PX
    })
    expect(result).toEqual({ shown: 3, overflowCount: 50, truncateLast: false })
  })
})

describe('BotItemLinkChips overflow pill and popover', () => {
  const OriginalResizeObserver = globalThis.ResizeObserver

  beforeEach(() => {
    resizeObservers = []
    globalThis.ResizeObserver = MockResizeObserver
  })

  afterEach(() => {
    cleanup()
    globalThis.ResizeObserver = OriginalResizeObserver
  })

  it('hides the +N pill when all links fit and recalculates live on container resize', () => {
    const { container } = render(
      <TooltipProvider>
        <BotItemLinkChips bot={fixtureCos} links={SAMPLE_LINKS} chat="Home" />
      </TooltipProvider>
    )

    // Wide container: all 4 chips fit (100 + 100 + 160 + 140 + 12 = 512 <= 560).
    act(() => {
      mockRowAndChipWidths(container, 560, [100, 100, 160, 140])
      triggerAllResizeObservers()
    })
    expect(container.querySelector('[data-bot-item-links-overflow]')).toBeNull()

    // Narrow to 370px: chips 0 & 1 fit wholly (204px), chip 2 truncates cleanly (124px >= 116px), +1 hidden.
    act(() => {
      mockRowAndChipWidths(container, 370, [100, 100, 240, 140])
      triggerAllResizeObservers()
    })
    const plusOne = container.querySelector<HTMLButtonElement>('[data-bot-item-links-overflow]')
    expect(plusOne?.textContent).toBe('+1')
    expect(plusOne?.getAttribute('aria-label')).toBe('1 more link')
    expect(plusOne?.getAttribute('aria-expanded')).toBe('false')
    expect(plusOne?.getAttribute('aria-haspopup')).toBe('dialog')

    // Narrow further to 270px: only chips 0 & 1 fit, +2 hidden.
    act(() => {
      mockRowAndChipWidths(container, 270, [100, 100, 240, 140])
      triggerAllResizeObservers()
    })
    const plusTwo = container.querySelector<HTMLButtonElement>('[data-bot-item-links-overflow]')
    expect(plusTwo?.textContent).toBe('+2')
    expect(plusTwo?.getAttribute('aria-label')).toBe('2 more links')

    // Widen back to 620px: +N disappears immediately with zero hysteresis.
    act(() => {
      mockRowAndChipWidths(container, 620, [100, 100, 240, 140])
      triggerAllResizeObservers()
    })
    expect(container.querySelector('[data-bot-item-links-overflow]')).toBeNull()
  })

  it('opens the borderless glass popover with overflowing links and closes on link activation, Escape, and outside click', async () => {
    const openedUrls: string[] = []
    const onLinkClick = vi.fn((event: React.MouseEvent, url?: string) => {
      event.preventDefault()
      if (url) {
        openedUrls.push(url)
      }
    })

    const { container } = render(
      <TooltipProvider>
        <NativeChatLinkClickContext value={onLinkClick}>
          <BotItemLinkChips bot={fixtureCos} links={SAMPLE_LINKS} chat="Home" />
        </NativeChatLinkClickContext>
      </TooltipProvider>
    )

    // 260px container: chips 0 & 1 (Issue #115, PR #116) fit; docs link and settled worker overflow (+2).
    act(() => {
      mockRowAndChipWidths(container, 260, [100, 100, 160, 220])
      triggerAllResizeObservers()
    })

    const trigger = screen.getByRole('button', { name: '2 more links' })
    expect(trigger.textContent).toBe('+2')
    expect(trigger.className).toContain('border-0')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    // Open popover via click.
    act(() => {
      fireEvent.click(trigger)
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    const dialog = screen.getByRole('dialog', { name: '2 more links' })
    expect(dialog.className).toContain('knotport-popover-glass')
    // Only the 2 overflowing links are listed (the 2 visible header chips are excluded).
    expect(
      within(dialog).getByText('docs.example.com/engineering/scroll-anchor-guide')
    ).toBeTruthy()
    expect(
      within(dialog).getByText('Reproduce chat task link jump and record side-by-side verification')
    ).toBeTruthy()
    expect(within(dialog).queryByText('Stabilize chat scroll anchor')).toBeNull()

    // Clicking an overflowing link activates it and closes the popover.
    const docsButton = within(dialog).getByRole('button', {
      name: /docs\.example\.com\/engineering\/scroll-anchor-guide/
    })
    act(() => {
      fireEvent.click(docsButton)
    })
    expect(openedUrls).toEqual(['https://docs.example.com/engineering/scroll-anchor-guide'])
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('dialog', { name: '2 more links' })).toBeNull()

    // Reopen and dismiss with Escape -> popover closes and focus returns to trigger.
    act(() => {
      trigger.focus()
      fireEvent.click(trigger)
    })
    const reopened = screen.getByRole('dialog', { name: '2 more links' })
    await act(async () => {
      fireEvent.keyDown(reopened, { key: 'Escape', bubbles: true, cancelable: true })
      await Promise.resolve()
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('dialog', { name: '2 more links' })).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // Reopen and dismiss via outside pointer interaction.
    await act(async () => {
      fireEvent.click(trigger)
      // Radix DismissableLayer registers its document pointerdown listener after a macrotask.
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByRole('dialog', { name: '2 more links' })).toBeTruthy()
    act(() => {
      fireEvent.pointerDown(document.body, { pointerType: 'mouse' })
      fireEvent.click(document.body)
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('dialog', { name: '2 more links' })).toBeNull()
  })
})
