// @vitest-environment happy-dom

import { useRef } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GroupMessageRailItem } from './group-message-rail-types'
import { GroupMessageRail } from './GroupMessageRail'
import { useGroupMessageRail } from './use-group-message-rail'

const SAMPLE_ITEMS: GroupMessageRailItem[] = [
  {
    id: 'msg-1',
    scrollKey: 'msg-1',
    senderId: 'acct-self',
    senderName: 'Shu',
    isSelf: true,
    senderRole: 'self',
    requestKind: 'message',
    mentionedBotNames: [],
    promptPreview: 'Let us kick off the group review.',
    timestamp: Date.UTC(2026, 10, 20, 9, 0)
  },
  {
    id: 'msg-2',
    scrollKey: 'msg-2',
    senderId: 'acct-lin',
    senderName: 'Lin',
    isSelf: false,
    senderRole: 'member',
    requestKind: 'bot_request',
    mentionedBotNames: ['Reviewer'],
    promptPreview: 'Hey @Reviewer can you audit the sync protocol?',
    replyPreview: 'Verified idempotency keys and backoff jitter.',
    timestamp: Date.UTC(2026, 10, 20, 9, 2)
  },
  {
    id: 'msg-3',
    scrollKey: 'msg-3',
    senderId: 'acct-maya',
    senderName: 'Maya',
    isSelf: false,
    senderRole: 'member',
    requestKind: 'delegation',
    mentionedBotNames: ['Planner'],
    promptPreview: 'Prepare release checklist',
    replyPreview: 'Checklist drafted with 4 gates.',
    timestamp: Date.UTC(2026, 10, 20, 9, 5)
  }
]

function Harness({
  items = SAMPLE_ITEMS,
  onSelect
}: {
  items?: readonly GroupMessageRailItem[]
  onSelect: (item: GroupMessageRailItem) => void
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rail = useGroupMessageRail({ scrollRef, items })
  return (
    <TooltipProvider>
      <div className="relative h-[500px] w-[720px]">
        <div ref={scrollRef} data-group-chat-scroll="">
          {items.map((item) => (
            <div key={item.id} data-group-rail-anchor={item.scrollKey}>
              {item.promptPreview}
            </div>
          ))}
        </div>
        <GroupMessageRail
          rail={rail}
          scrollRef={scrollRef}
          onSelect={(item) => {
            rail.jumpToItem(item)
            onSelect(item)
          }}
        />
      </div>
    </TooltipProvider>
  )
}

const onSelect = vi.fn<(item: GroupMessageRailItem) => void>()

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(720)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1500)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 400))
  onSelect.mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const ticks = (container: HTMLElement): HTMLButtonElement[] =>
  Array.from(container.querySelectorAll<HTMLButtonElement>('[data-group-rail-tick]'))

const listPanel = (): HTMLElement | null => document.body.querySelector('[data-group-rail-panel]')

describe('GroupMessageRail', () => {
  it('renders differentiated ticks per sender and request kind', () => {
    const { container } = render(<Harness onSelect={onSelect} />)
    const rendered = ticks(container)
    expect(rendered).toHaveLength(3)

    expect(rendered[0]?.getAttribute('data-sender-role')).toBe('self')
    expect(rendered[0]?.getAttribute('data-request-kind')).toBe('message')
    expect(rendered[0]?.getAttribute('data-hue-index')).toBe('self')

    expect(rendered[1]?.getAttribute('data-sender-role')).toBe('member')
    expect(rendered[1]?.getAttribute('data-request-kind')).toBe('bot_request')
    expect(rendered[1]?.getAttribute('data-hue-index')).not.toBe('self')

    expect(rendered[2]?.getAttribute('data-sender-role')).toBe('member')
    expect(rendered[2]?.getAttribute('data-request-kind')).toBe('delegation')
    expect(rendered[2]?.getAttribute('data-hue-index')).not.toBe(
      rendered[1]?.getAttribute('data-hue-index')
    )

    // @Bot requests and delegations draw a leading 3px dot beside the dash; regular messages do not.
    expect(rendered[0]?.querySelectorAll('span')).toHaveLength(1)
    expect(rendered[1]?.querySelectorAll('span')).toHaveLength(2)
    expect(rendered[2]?.querySelectorAll('span')).toHaveLength(2)
  })

  it('shows hover preview card with sender name, You/request badge, prompt, and reply snippet', () => {
    const { container } = render(<Harness onSelect={onSelect} />)
    const selfTick = ticks(container)[0]!
    fireEvent.pointerEnter(selfTick, { pointerType: 'mouse' })

    const selfPreview = document.body.querySelector('[data-group-rail-preview]')
    expect(selfPreview?.textContent).toContain('Shu')
    expect(selfPreview?.textContent).toContain('You')
    expect(selfPreview?.textContent).toContain('Let us kick off the group review.')

    const botTick = ticks(container)[1]!
    fireEvent.pointerEnter(botTick, { pointerType: 'mouse' })

    const botPreview = document.body.querySelector('[data-group-rail-preview]')
    expect(botPreview?.textContent).toContain('Lin')
    expect(botPreview?.textContent).toContain('@Reviewer')
    expect(botPreview?.textContent).toContain('Hey @Reviewer can you audit the sync protocol?')
    expect(botPreview?.textContent).toContain('Verified idempotency keys and backoff jitter.')
  })

  it('opens the expanded panel with sender & bot-request filter chips, search, and jump callback', () => {
    const { container } = render(<Harness onSelect={onSelect} />)
    const trigger = container.querySelector<HTMLButtonElement>('[data-group-rail-list-trigger]')!
    fireEvent.click(trigger)

    const panel = listPanel()
    expect(panel).not.toBeNull()
    expect(panel?.querySelectorAll('[data-group-rail-panel-item]')).toHaveLength(3)

    // Filter to Bot requests (bot_request + delegation = 2 items).
    const botRequestsChip = panel!.querySelector<HTMLButtonElement>(
      '[data-group-rail-filter="bot_requests"]'
    )!
    fireEvent.click(botRequestsChip)
    expect(panel?.querySelectorAll('[data-group-rail-panel-item]')).toHaveLength(2)

    // Filter to teammate Lin specifically (1 item).
    const linChip = panel!.querySelector<HTMLButtonElement>(
      '[data-group-rail-filter="sender:acct-lin"]'
    )!
    fireEvent.click(linChip)
    const filteredRows = panel!.querySelectorAll<HTMLElement>('[data-group-rail-panel-item]')
    expect(filteredRows).toHaveLength(1)
    expect(filteredRows[0]?.getAttribute('data-group-rail-panel-item')).toBe('msg-2')

    // Reset to All and search by keyword.
    const allChip = panel!.querySelector<HTMLButtonElement>('[data-group-rail-filter="all"]')!
    fireEvent.click(allChip)
    const input = panel!.querySelector<HTMLInputElement>('input')!
    fireEvent.change(input, { target: { value: 'checklist' } })
    const searchedRows = panel!.querySelectorAll<HTMLElement>('[data-group-rail-panel-item]')
    expect(searchedRows).toHaveLength(1)
    expect(searchedRows[0]?.getAttribute('data-group-rail-panel-item')).toBe('msg-3')

    // Clicking the row triggers jump callback and flashes the target message anchor.
    fireEvent.click(searchedRows[0]!)
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-3' }))
    const anchor = container.querySelector('[data-group-rail-anchor="msg-3"]')
    expect(anchor?.getAttribute('data-group-rail-flash')).toBe('true')
  })

  it('tracks the active tick as the transcript scrolls', () => {
    vi.useFakeTimers()
    const { container } = render(<Harness onSelect={onSelect} />)
    const scroller = container.querySelector<HTMLElement>('[data-group-chat-scroll]')!
    const anchors = container.querySelectorAll<HTMLElement>('[data-group-rail-anchor]')

    Object.defineProperty(scroller, 'scrollHeight', { value: 1500, configurable: true })
    Object.defineProperty(scroller, 'scrollTop', { value: 200, configurable: true })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      if (this === scroller) {
        return new DOMRect(0, 0, 720, 500)
      }
      if (this === anchors[0]) {
        return new DOMRect(0, -180, 720, 80)
      }
      if (this === anchors[1]) {
        return new DOMRect(0, 20, 720, 80)
      }
      if (this === anchors[2]) {
        return new DOMRect(0, 220, 720, 80)
      }
      return new DOMRect(0, 0, 300, 400)
    })

    fireEvent.scroll(scroller)
    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(ticks(container).map((tick) => tick.getAttribute('aria-current'))).toEqual([
      null,
      'true',
      null
    ])
    vi.useRealTimers()
  })
})
