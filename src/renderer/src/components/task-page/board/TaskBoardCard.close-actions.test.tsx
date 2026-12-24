// @vitest-environment happy-dom
// A Knotport item's Tasks card closes from its hover actions: Done peels it, Cancel (Dismiss for an
// ask) burns it, and it leaves the board in the click while the write is still on its way. Its List
// row only slides aside as it fades.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as bulkWrites from '@/components/bots/items/bot-item-bulk-writes'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { resetCardRemovals } from '@/lib/card-exit-motion/card-exit-removals'
import { createGlobalSettingsFixture } from '../../../../../shared/settings/global-settings-test-fixture'
import { TASK_BOARD_COLUMN_IDS } from '../../../../../shared/work-items/task-board-status'
import type { TaskBoardCardClose } from './TaskBoardCardCloseActions'

const writes = vi.hoisted(() => ({
  status: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  dismiss: vi.fn<(...args: unknown[]) => Promise<unknown>>()
}))
const playCardExit = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())

vi.mock('@/components/bots/items/bot-item-bulk-writes', async (importOriginal) => ({
  ...(await importOriginal<typeof bulkWrites>()),
  setBotItemsStatus: writes.status,
  dismissBotItems: writes.dismiss
}))
vi.mock('@/lib/card-exit-motion/card-exit-motion', () => ({ playCardExit }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

import { TaskBoardCard } from './TaskBoardCard'
import { TaskBoardListRow } from './TaskBoardListRow'
import { KNOTPORT_COLUMNS } from './task-board-fixture-knotport'
import { useTaskBoardCardClose, useVisibleTaskBoardColumns } from './use-task-board-card-close'
import type { TaskBoardCard as TaskBoardCardModel } from './use-task-board-columns'

const noop = () => {}

function find(title: string): TaskBoardCardModel {
  for (const id of TASK_BOARD_COLUMN_IDS) {
    const card = KNOTPORT_COLUMNS[id].find((entry) => entry.item.title === title)
    if (card) {
      return card
    }
  }
  throw new Error(`no fixture card titled ${title}`)
}

const WORKING = find('Draft the 0.42 release notes from merged PRs')
const ASK = find('Pick a name for the sync service')
const DONE = find('Summarize last week’s crash reports')

function Card({
  card,
  onOpen = noop,
  onClose
}: {
  card: TaskBoardCardModel
  onOpen?: (card: TaskBoardCardModel) => void
  onClose?: (card: TaskBoardCardModel, close: TaskBoardCardClose) => void
}): React.JSX.Element {
  return (
    <TaskBoardCard
      card={card}
      selected={false}
      focused={false}
      contextOpen={false}
      dragging={false}
      onOpen={onOpen}
      onFocusCard={noop}
      onCardDragStart={noop}
      onCardDragEnd={noop}
      onClose={onClose}
    />
  )
}

/** The board's columns as the page shows them, closing through the page's own close. */
function Board(): React.JSX.Element {
  const columns = useVisibleTaskBoardColumns(KNOTPORT_COLUMNS)
  const close = useTaskBoardCardClose(noop)
  return (
    <div data-exit-motion-scope="">
      {TASK_BOARD_COLUMN_IDS.map((id) => (
        <section key={id} data-exit-motion-list="">
          {columns[id].map((card) => (
            <Card key={card.item.key} card={card} onClose={close} />
          ))}
        </section>
      ))}
    </div>
  )
}

/** The List view's rows, closing through the page's own close. */
function List(): React.JSX.Element {
  const columns = useVisibleTaskBoardColumns(KNOTPORT_COLUMNS)
  const close = useTaskBoardCardClose(noop)
  return (
    <div data-exit-motion-scope="">
      {TASK_BOARD_COLUMN_IDS.flatMap((id) =>
        columns[id].map((card) => (
          <TaskBoardListRow
            key={card.item.key}
            id={id}
            card={card}
            selected={false}
            onOpen={noop}
            onClose={close}
          />
        ))
      )}
    </div>
  )
}

function rowNamed(title: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-task-board-card]'))
  const row = rows.find((el) => el.textContent?.includes(title))
  if (!row) {
    throw new Error(`no row titled ${title}`)
  }
  return row
}

function reduceMotion(reduce: boolean): void {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduce,
    media: query,
    addEventListener: noop,
    removeEventListener: noop
  }))
}

function cardNamed(title: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(title.replace(/[.]/g, '\\.')) })
}

function shownTitles(): string[] {
  return Array.from(document.querySelectorAll('[data-task-board-card]')).map(
    (card) => card.getAttribute('aria-label') ?? ''
  )
}

beforeEach(() => {
  reduceMotion(false)
  useAppStore.setState({ settings: createGlobalSettingsFixture() })
})

afterEach(() => {
  cleanup()
  resetCardRemovals()
  playCardExit.mockReset()
  writes.status.mockReset()
  writes.dismiss.mockReset()
  toastError.mockReset()
  useAppStore.setState({ settings: null })
})

it('shows Done and Cancel on an open item, revealed on hover or focus over its time', () => {
  render(<Card card={WORKING} onClose={noop} />, { wrapper: TooltipProvider })
  const card = cardNamed(WORKING.item.title)
  const done = within(card).getByRole('button', { name: 'Done' })
  within(card).getByRole('button', { name: 'Cancel' })
  const actions = done.parentElement!
  expect(card.className).toContain('group/card')
  expect(actions.className).toContain('opacity-0')
  expect(actions.className).toContain('group-hover/card:opacity-100')
  expect(actions.className).toContain('group-has-[:focus-visible]/card:opacity-100')
  // The actions are left out of the card's exit picture.
  expect(actions.getAttribute('data-exit-snapshot')).toBe('skip')
})

it('closes the card from its actions without opening its details', () => {
  const onOpen = vi.fn()
  const onClose = vi.fn()
  render(<Card card={WORKING} onOpen={onOpen} onClose={onClose} />, { wrapper: TooltipProvider })
  const card = cardNamed(WORKING.item.title)
  fireEvent.click(within(card).getByRole('button', { name: 'Done' }), { clientX: 40, detail: 1 })
  fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }), { detail: 0 })
  expect(onOpen).not.toHaveBeenCalled()
  expect(onClose.mock.calls.map(([, close]) => [close.kind, close.point === null])).toEqual([
    ['done', false],
    ['cancel', true]
  ])
  expect(card.contains(onClose.mock.calls[0]![1].from)).toBe(true)
})

it('offers Dismiss for an ask, and nothing for a closed item, another provider or no handler', () => {
  const onClose = vi.fn()
  render(<Card card={ASK} onClose={onClose} />, { wrapper: TooltipProvider })
  fireEvent.click(within(cardNamed(ASK.item.title)).getByRole('button', { name: 'Dismiss' }))
  expect(onClose.mock.calls[0]![1].kind).toBe('dismiss')
  cleanup()

  const github = KNOTPORT_COLUMNS.todo.find((card) => card.item.provider !== 'knotport')!
  for (const card of [DONE, github]) {
    render(<Card card={card} onClose={onClose} />, { wrapper: TooltipProvider })
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
    cleanup()
  }
  render(<Card card={WORKING} />, { wrapper: TooltipProvider })
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
})

it('drops closed cards at once, peeling Done and burning Cancel, and brings back a failed one', async () => {
  const pending: { reject: (error: Error) => void }[] = []
  writes.status.mockImplementation(
    () => new Promise((_, reject) => pending.push({ reject: (error) => reject(error) }))
  )
  writes.dismiss.mockImplementation(() => new Promise(noop))
  render(<Board />, { wrapper: TooltipProvider })
  const before = shownTitles().length

  act(() => {
    fireEvent.click(within(cardNamed(WORKING.item.title)).getByRole('button', { name: 'Done' }))
    fireEvent.click(within(cardNamed(ASK.item.title)).getByRole('button', { name: 'Dismiss' }))
  })
  expect(shownTitles()).toHaveLength(before - 2)
  expect(playCardExit.mock.calls.map(([request]) => [request.action, request.effect])).toEqual([
    ['done', 'peel'],
    ['dismiss', 'burn']
  ])
  expect(writes.status).toHaveBeenCalledWith(expect.anything(), [expect.any(String)], 'done')
  expect(writes.dismiss).toHaveBeenCalledTimes(1)

  await act(async () => pending[0]!.reject(new Error('host refused')))
  expect(shownTitles()).toHaveLength(before - 1)
  expect(shownTitles().some((label) => label.includes(WORKING.item.title))).toBe(true)
  expect(toastError).toHaveBeenCalledTimes(1)
})

it('slides a List row aside as it fades instead of peeling or burning it, or only fades it', () => {
  writes.status.mockImplementation(() => new Promise(noop))
  writes.dismiss.mockImplementation(() => new Promise(noop))
  render(<List />, { wrapper: TooltipProvider })
  const before = document.querySelectorAll('[data-task-board-card]').length

  act(() => {
    fireEvent.click(within(rowNamed(WORKING.item.title)).getByRole('button', { name: 'Done' }))
  })
  reduceMotion(true)
  act(() => {
    fireEvent.click(within(rowNamed(ASK.item.title)).getByRole('button', { name: 'Dismiss' }))
  })
  expect(document.querySelectorAll('[data-task-board-card]')).toHaveLength(before - 2)
  expect(
    playCardExit.mock.calls.map(([request]) => [request.action, request.effect, request.shape])
  ).toEqual([
    ['done', 'slide', 'wide-row'],
    ['dismiss', 'fade', 'wide-row']
  ])
})
