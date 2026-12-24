// @vitest-environment happy-dom
// Closing a Home row: its exit plays and the row leaves in the click, before the host write answers,
// so the next row can be closed at once. A failed write brings the row back.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useMemo, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as bulkWrites from './bot-item-bulk-writes'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { resetCardRemovals } from '@/lib/card-exit-motion/card-exit-removals'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { groupBotItems } from '../../../../../shared/bots/bot-item-groups'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { createGlobalSettingsFixture } from '../../../../../shared/settings/global-settings-test-fixture'

const writes = vi.hoisted(() => ({
  status: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  dismiss: vi.fn<(...args: unknown[]) => Promise<unknown>>()
}))
const playCardExit = vi.hoisted(() => vi.fn())

vi.mock('./use-bot-items', () => ({ setBotItemsStatus: vi.fn() }))
vi.mock('./bot-item-bulk-writes', async (importOriginal) => ({
  ...(await importOriginal<typeof bulkWrites>()),
  setBotItemsStatus: writes.status,
  dismissShownBotItems: writes.dismiss
}))
vi.mock('@/lib/card-exit-motion/card-exit-motion', () => ({ playCardExit }))

import { BotItemsList } from './BotItemsList'

const BOT: Bot = {
  id: 'bot-a',
  name: 'Bot builder',
  hostId: 'local',
  folder: 'bot-builder',
  folderWorkspaceId: 'w1',
  agent: 'codex',
  avatar: null,
  paused: false,
  permissionMode: 'ask',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  chatSessionId: null,
  linear: null,
  github: null,
  createdAt: 1,
  updatedAt: 1
}
const NOW = Date.parse('2026-11-20T12:00:00Z')
const ITEMS = [1, 2, 3, 4].map((n) =>
  makeTestBotItem(n, { status: 'working', lastActivityAt: NOW - n * 1000 })
)

function Panel({ items }: { items: readonly BotItem[] }): React.JSX.Element {
  const scroller = useRef<HTMLDivElement | null>(null)
  const groups = useMemo(() => groupBotItems(items, null, NOW, 'e10'), [items])
  return (
    <div ref={scroller} data-bot-items-scroller="" style={{ height: 400, overflowY: 'auto' }}>
      <BotItemsList
        allClear={null}
        bot={BOT}
        groups={groups}
        seenEventId="e10"
        closedTotal={0}
        onMoreClosed={null}
        staleDays={null}
        now={NOW}
        onOpen={() => {}}
        scroller={scroller}
      />
    </div>
  )
}

type Pending = { resolve: () => void; reject: (error: Error) => void }

function pendingWrites(): Pending[] {
  const pending: Pending[] = []
  writes.status.mockImplementation(
    () =>
      new Promise<unknown>((resolve, reject) => {
        pending.push({ resolve: () => resolve(undefined), reject })
      })
  )
  return pending
}

function shownRows(): string[] {
  return Array.from(document.querySelectorAll('[data-bot-item]')).map(
    (row) => row.getAttribute('data-bot-item') ?? ''
  )
}

function rowButton(number: number, label: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-bot-item="${number}"]`)
  if (!row) {
    throw new Error(`row ${number} is not shown`)
  }
  const button = row.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
  if (!button) {
    throw new Error(`row ${number} has no ${label}`)
  }
  return button
}

function reduceMotion(on: boolean): void {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: on && query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, 320, 30)
  )
  reduceMotion(false)
  useAppStore.setState({ settings: createGlobalSettingsFixture() })
})

afterEach(() => {
  cleanup()
  resetCardRemovals()
  playCardExit.mockReset()
  writes.status.mockReset()
  writes.dismiss.mockReset()
  useAppStore.setState({ settings: null })
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('drops rows closed in quick succession at once, each with its own exit', () => {
  const pending = pendingWrites()
  render(<Panel items={ITEMS} />, { wrapper: TooltipProvider })
  expect(shownRows()).toEqual(['1', '2', '3', '4'])

  act(() => {
    fireEvent.click(rowButton(1, 'Done'))
    fireEvent.click(rowButton(2, 'Done'))
    fireEvent.click(rowButton(3, 'Cancel'))
  })

  // Every write is still waiting on the host, and the rows have already gone.
  expect(pending).toHaveLength(3)
  expect(shownRows()).toEqual(['4'])
  expect(playCardExit.mock.calls.map(([request]) => [request.key, request.effect])).toEqual([
    ['bot-item:bot-a:uid-1', 'peel'],
    ['bot-item:bot-a:uid-2', 'peel'],
    ['bot-item:bot-a:uid-3', 'burn']
  ])
  const started = playCardExit.mock.calls[0]![0]
  expect(started.action).toBe('done')
  expect(started.element.getAttribute('data-exit-motion-item')).toBe('card')
})

it('brings a row back when its write fails, leaving the others closed', async () => {
  const pending = pendingWrites()
  render(<Panel items={ITEMS} />, { wrapper: TooltipProvider })
  act(() => {
    fireEvent.click(rowButton(1, 'Done'))
    fireEvent.click(rowButton(2, 'Cancel'))
  })
  expect(shownRows()).toEqual(['3', '4'])

  await act(async () => {
    pending[0]!.resolve()
    pending[1]!.reject(new Error('host refused'))
  })
  expect(shownRows()).toEqual(['2', '3', '4'])
})

it('shows a row in its new place once the host read carries the new status', () => {
  pendingWrites()
  const view = render(<Panel items={ITEMS} />, { wrapper: TooltipProvider })
  act(() => fireEvent.click(rowButton(1, 'Done')))
  expect(shownRows()).not.toContain('1')

  const answered = ITEMS.map((item) =>
    item.uid === 'uid-1' ? { ...item, status: 'done' as const, closedAt: NOW } : item
  )
  view.rerender(<Panel items={answered} />)
  // Closed rows start folded; the row is no longer hidden by its exit, only by its group.
  expect(shownRows()).toEqual(['2', '3', '4'])
  expect(screen.getByRole('button', { name: /^Closed/ })).toBeTruthy()
})

it.each([
  { motion: 'expressive', cancel: 'plume', done: 'peel', canceled: 'plume' },
  { motion: 'expressive', cancel: 'blocks', done: 'peel', canceled: 'blocks' },
  { motion: 'subtle', cancel: 'burn', done: 'peel', canceled: 'peel' },
  { motion: 'off', cancel: 'burn', done: 'fade', canceled: 'fade' }
] as const)(
  'plays $done for Done and $canceled for Cancel with $motion / $cancel',
  ({ motion, cancel, done, canceled }) => {
    pendingWrites()
    useAppStore.setState({
      settings: {
        ...createGlobalSettingsFixture(),
        cardExitMotion: motion,
        cardExitCancelEffect: cancel
      }
    })
    render(<Panel items={ITEMS} />, { wrapper: TooltipProvider })
    act(() => {
      fireEvent.click(rowButton(1, 'Done'))
      fireEvent.click(rowButton(2, 'Cancel'))
    })
    expect(playCardExit.mock.calls.map(([request]) => request.effect)).toEqual([done, canceled])
  }
)

it('fades every close when the system asks for reduced motion', () => {
  pendingWrites()
  reduceMotion(true)
  render(<Panel items={ITEMS} />, { wrapper: TooltipProvider })
  act(() => {
    fireEvent.click(rowButton(1, 'Done'))
    fireEvent.click(rowButton(2, 'Cancel'))
  })
  expect(playCardExit.mock.calls.map(([request]) => request.effect)).toEqual(['fade', 'fade'])
  expect(shownRows()).toEqual(['3', '4'])
})
