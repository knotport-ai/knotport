// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { nativeChatFindScrollDelta } from './native-chat-find-visibility'
import type { NativeChatHostFind } from './native-chat-host-find'
import { useNativeChatFindMatches } from './use-native-chat-find-matches'
import { useNativeChatHostFind } from './use-native-chat-host-find'

vi.mock('@/store', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create(() => ({ unifiedTabsByWorktree: {}, keybindings: {} })) }
})

const VIEW = new DOMRect(0, 0, 400, 300)
const BAR = new DOMRect(200, 0, 200, 60)
const LINE = 12
const NO_ITEMS: readonly AgentJournalRenderItem[] = []

/** Where each row's text starts in the transcript, before scrolling. */
const tops = new Map<string, number>()
const revealed: string[] = []

const rowOf = (node: Node): HTMLElement | null =>
  (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-row]') ?? null
const scroller = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[data-native-chat-scroll]')
  if (!element) {
    throw new Error('no transcript')
  }
  return element
}

function Chat({ unfolded }: { unfolded: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const { matchCount } = useNativeChatFindMatches({
    rootRef,
    barRef,
    query: 'backlog',
    isVisible: true,
    revealMatch: (match) => {
      revealed.push(rowOf(match.startContainer)?.dataset.row ?? '')
      scroller().scrollTop += nativeChatFindScrollDelta(match.getBoundingClientRect(), VIEW, BAR)
    }
  })
  return (
    <div ref={rootRef}>
      <div ref={barRef} data-bar="">
        {matchCount}
      </div>
      <div data-native-chat-scroll="">
        <div data-native-chat-transcript-column="" data-native-chat-bot-find-unfolded={unfolded}>
          {unfolded ? (
            <div data-row="update">Cleared the whole backlog</div>
          ) : (
            <div data-row="preview" style={{ overflow: 'hidden' }}>
              Two updates, the last about the backlog
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const frames = (count: number): Promise<void> =>
  act(async () => {
    for (let index = 0; index < count; index += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  })
const count = (): string | null | undefined => document.querySelector('[data-bar]')?.textContent

beforeEach(() => {
  tops.clear()
  revealed.length = 0
  // The preview is one short line; the word it cuts off starts past its end.
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.dataset.row === 'preview' ? 500 : 0
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[data-bar]')) {
      return BAR
    }
    return this.matches('[data-row="preview"]') ? new DOMRect(0, 100, 120, LINE) : VIEW
  })
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    const row = rowOf(this.startContainer)?.dataset.row ?? ''
    return row === 'preview'
      ? new DOMRect(300, 100, 40, LINE)
      : new DOMRect(220, (tops.get(row) ?? 0) - scroller().scrollTop, 40, LINE)
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('a word cut off in a folded preview leaves the scroll to the update that opens', async () => {
  tops.set('update', 900)
  const view = render(<Chat unfolded={false} />)
  await frames(4)
  expect(count()).toBe('0')
  expect(revealed).toEqual([])
  view.rerender(<Chat unfolded />)
  await frames(6)
  expect(count()).toBe('1')
  expect(revealed).toEqual(['update'])
})

it('keeps the first match in view while the opened rows find their place, then lets go', async () => {
  tops.set('update', 120)
  const view = render(<Chat unfolded={false} />)
  view.rerender(<Chat unfolded />)
  await frames(1)
  expect(revealed).toEqual([])
  // Rows above it grow as they are measured, and push it out of view.
  tops.set('update', 700)
  await frames(2)
  expect(revealed).toEqual(['update'])
  // Then they shrink, which leaves it in the view but under the Find bar.
  tops.set('update', scroller().scrollTop + 20)
  await frames(2)
  expect(revealed).toEqual(['update', 'update'])
  await frames(6)
  // A row that changes later on moves nothing.
  tops.set('update', 2_000)
  await frames(4)
  expect(revealed).toEqual(['update', 'update'])
})

it.each([
  ['before the updates open', true],
  ['while the opened rows find their place', false]
])('a reader who scrolls %s keeps their place', async (_when, early) => {
  tops.set('update', early ? 900 : 120)
  const view = render(<Chat unfolded={false} />)
  if (early) {
    fireEvent.wheel(scroller(), { deltaY: 40 })
  }
  view.rerender(<Chat unfolded />)
  await frames(1)
  if (!early) {
    fireEvent.wheel(scroller(), { deltaY: 40 })
    tops.set('update', 900)
  }
  await frames(6)
  expect(count()).toBe('1')
  expect(revealed).toEqual([])
})

describe('a first match in a row too far to be drawn', () => {
  const item: AgentJournalRenderItem = {
    itemId: 'far',
    revision: 1,
    sequence: 1,
    observedAt: 1,
    turnScope: { kind: 'thread' },
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'The backlog.' }] }
  }
  const match = { itemId: 'far', sequence: 1, occurrence: 0, index: 0 }
  const host: NativeChatHostFind = {
    search: async () => ({ totalMatches: 1, complete: true, match, before: 0, covered: [] }),
    items: [item],
    liveItems: [item],
    openAt: async () => true,
    returnToLive: () => {}
  }
  const revealMatch = (): void => {}
  function Far({ revealRow }: { revealRow: (messageId: string) => void }) {
    const rootRef = useRef<HTMLDivElement>(null)
    const barRef = useRef<HTMLDivElement>(null)
    useNativeChatHostFind({
      host,
      revealRow,
      rootRef,
      barRef,
      query: 'backlog',
      isVisible: true,
      revealMatch
    })
    return (
      <div ref={rootRef}>
        <div data-native-chat-scroll="">
          <div data-native-chat-transcript-column="" />
        </div>
      </div>
    )
  }

  it.each([true, false])('is brought in unless the reader scrolled first (%s)', async (scrolls) => {
    const revealRow = vi.fn()
    render(<Far revealRow={revealRow} />)
    if (scrolls) {
      fireEvent.wheel(scroller(), { deltaY: 40 })
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    expect(revealRow.mock.calls.map(([id]) => id)).toEqual(scrolls ? [] : ['far'])
  })
})

describe('a first match in history not loaded yet', () => {
  const item: AgentJournalRenderItem = {
    itemId: 'old',
    revision: 1,
    sequence: 1,
    observedAt: 1,
    turnScope: { kind: 'thread' },
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'The backlog.' }] }
  }
  const match = { itemId: 'old', sequence: 1, occurrence: 0, index: 0 }
  const revealMatch = (): void => {}
  type Opening = { signal: AbortSignal; arrive: () => void }
  function mountOld({ unfolded = true, loaded = false } = {}) {
    const openings: Opening[] = []
    const revealRow = vi.fn<(messageId: string) => void>()
    const search = vi.fn<NativeChatHostFind['search']>(async () => ({
      totalMatches: 1,
      complete: true,
      match,
      before: 0,
      covered: []
    }))
    const returnToLive = (): void => {}
    function Old({ unfolded: open }: { unfolded: boolean }) {
      const rootRef = useRef<HTMLDivElement>(null)
      const barRef = useRef<HTMLDivElement>(null)
      const [items, setItems] = useState<readonly AgentJournalRenderItem[]>(loaded ? [item] : [])
      // Shows the page unless it was called off, as the chat's history window does.
      const [openAt] = useState<NativeChatHostFind['openAt']>(() => async (_sequence, signal) => {
        const page = Promise.withResolvers<void>()
        openings.push({ signal, arrive: page.resolve })
        await page.promise
        if (signal.aborted) {
          return false
        }
        setItems([item])
        return true
      })
      const { matchCount, step } = useNativeChatHostFind({
        host: { search, items, liveItems: loaded ? items : NO_ITEMS, openAt, returnToLive },
        revealRow,
        rootRef,
        barRef,
        query: 'backlog',
        isVisible: true,
        revealMatch
      })
      return (
        <div ref={rootRef}>
          <div ref={barRef}>
            <span data-bar="">{matchCount}</span>
            <button type="button" onClick={() => step(1)}>
              Next
            </button>
          </div>
          <div data-native-chat-scroll="" data-loaded={items.length}>
            <div data-native-chat-transcript-column="" data-native-chat-bot-find-unfolded={open}>
              {/* The page's rows near the reader; the match is further up. */}
              {items.length > 0 ? <div data-row="near">Morning notes</div> : null}
            </div>
          </div>
        </div>
      )
    }
    const view = render(<Old unfolded={unfolded} />)
    return {
      openings,
      revealRow,
      search,
      unfold: () => view.rerender(<Old unfolded />),
      next: () => fireEvent.click(view.getByRole('button', { name: 'Next' }))
    }
  }
  const pass = (ms: number): Promise<void> =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms))
    })
  /** The page is read and drawn, then searched. */
  const arrive = async (opening: Opening): Promise<void> => {
    await act(async () => opening.arrive())
    await pass(50)
  }
  const scroll = (): boolean => fireEvent.wheel(scroller(), { deltaY: 40 })

  it('is brought in when its page arrives', async () => {
    const { openings, revealRow } = mountOld()
    await pass(200)
    expect(openings).toHaveLength(1)
    await arrive(openings[0]!)
    expect(scroller().dataset.loaded).toBe('1')
    expect(revealRow.mock.calls.map(([id]) => id)).toEqual(['old'])
  })

  it('is called off by a reader who scrolls while its page loads, and Next still goes there', async () => {
    const { openings, revealRow, search, next } = mountOld()
    await pass(200)
    expect(search.mock.calls[0]?.[0]).toMatchObject({ firstOnly: true })
    expect(openings).toHaveLength(1)
    expect(openings[0]!.signal.aborted).toBe(false)
    scroll()
    expect(openings[0]!.signal.aborted).toBe(true)
    await arrive(openings[0]!)
    expect(scroller().dataset.loaded).toBe('0')
    expect(revealRow).not.toHaveBeenCalled()
    // The whole chat is counted all the same.
    expect(count()).toBe('1')
    next()
    await pass(50)
    expect(openings).toHaveLength(2)
    // The reader asked for this one, so scrolling on meanwhile keeps it.
    scroll()
    expect(openings[1]!.signal.aborted).toBe(false)
    await arrive(openings[1]!)
    expect(scroller().dataset.loaded).toBe('1')
    expect(revealRow.mock.calls.map(([id]) => id)).toEqual(['old'])
  })

  it.each([false, true])(
    'waits for the updates to open, unless the reader scrolls meanwhile (%s)',
    async (scrolls) => {
      const { revealRow, unfold } = mountOld({ unfolded: false, loaded: true })
      await pass(200)
      expect(revealRow).not.toHaveBeenCalled()
      if (scrolls) {
        scroll()
      }
      unfold()
      await pass(50)
      expect(revealRow.mock.calls.map(([id]) => id)).toEqual(scrolls ? [] : ['old'])
    }
  )
})
