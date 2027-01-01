// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  botPanelPage,
  fixtureCos as cos,
  stubBotPanel
} from '@/component-fixtures/fixture-bot-panel'
import { UNDERLINE_ITEM_COUNT_CLASS } from '@/components/ui/toggle-group'
import { useAppStore } from '@/store'
import { BotPanelViewSwitcher } from './BotPanelViewSwitcher'
import { goalsNow, sampleGoalResults } from './bot-goals.test-fixture'

const noActivity = { workers: [], inProgress: [], completed: [], automations: [], waits: [] }
const unseenProposal = { active: 3, proposals: 1, newestProposalAt: goalsNow, suggestions: 0 }

const tab = (name: RegExp): HTMLElement => screen.getByRole('radio', { name })
/** A tab's number as drawn, null without one. */
const count = (view: HTMLElement): HTMLElement | null =>
  view.querySelector<HTMLElement>('.tabular-nums')

beforeEach(() => {
  Reflect.set(window, 'api', { runtime: {} })
  useAppStore.setState(botPanelPage(true, null))
  stubBotPanel(noActivity, cos, [], [], sampleGoalResults)()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('sets the two views on one hairline, each with its count', () => {
  const onView = vi.fn()
  render(
    <BotPanelViewSwitcher
      bot={cos}
      view="items"
      onView={onView}
      needsYou={3}
      waiting={1}
      summary={unseenProposal}
    />
  )
  const row = screen.getByRole('radiogroup', { name: 'Show items or goals' })
  const items = screen.getByRole('radio', { name: 'Items 3 need you' })
  const goals = screen.getByRole('radio', { name: 'Goals 1 proposal waiting New' })
  expect(row.dataset.variant).toBe('underline')
  expect(row.parentElement?.classList.contains('border-b')).toBe(true)
  expect([...row.classList].filter((name) => /^(?:bg|p)-/.test(name))).toEqual([])
  for (const [view, words, number] of [
    [items, 'Items', '3'],
    [goals, 'Goals', '1']
  ] as const) {
    const label = view.querySelector<HTMLElement>('[data-slot="weight-stable-label"]')
    expect(label?.dataset.label).toBe(words)
    expect(label?.style.getPropertyValue('--weight-reserve')).toBe('500')
    // One plain number for both: no box, no border, digits that hold their width.
    const shown = count(view)
    expect(shown?.textContent).toBe(number)
    expect(shown?.getAttribute('aria-hidden')).toBe('true')
    for (const name of UNDERLINE_ITEM_COUNT_CLASS.split(' ')) {
      expect(name === 'text-muted-foreground' || shown?.classList.contains(name)).toBe(true)
    }
    expect(
      [...(shown?.classList ?? [])].filter((name) => /^(?:bg|border|ring)/.test(name))
    ).toEqual([])
  }
  // New ones stand out by tone alone.
  expect(count(items)?.classList.contains('text-muted-foreground')).toBe(true)
  expect(count(goals)?.classList.contains('text-foreground')).toBe(true)

  // Pressing the view that is on keeps it.
  fireEvent.click(items)
  expect(onView).not.toHaveBeenCalled()
  fireEvent.click(goals)
  expect(onView.mock.calls).toEqual([['goals']])
})

it('shows no count, dot or words when nothing waits, and caps a large count', () => {
  const at = (view: 'items' | 'goals', needsYou: number, waiting: number) => (
    <BotPanelViewSwitcher
      bot={cos}
      view={view}
      onView={() => {}}
      needsYou={needsYou}
      waiting={waiting}
      summary={undefined}
    />
  )
  const { rerender } = render(at('items', 0, 0))
  expect(tab(/^Items$/).textContent).toBe('Items')
  expect(tab(/^Goals$/).textContent).toBe('Goals')
  rerender(at('goals', 128, 100))
  expect(count(tab(/^Items 128 need you$/))?.textContent).toBe('99+')
  expect(count(tab(/^Goals 100 proposals waiting$/))?.textContent).toBe('99+')
  rerender(at('goals', 1, 99))
  expect(count(tab(/^Items 1 needs you$/))?.textContent).toBe('1')
  expect(count(tab(/^Goals 99 proposals waiting$/))?.textContent).toBe('99')
})
