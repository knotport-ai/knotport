// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  botPanelPage,
  fixtureCos as cos,
  stubBotPanel
} from '@/component-fixtures/fixture-bot-panel'
import { useAppStore } from '@/store'
import { BotPanelViewSwitcher } from './BotPanelViewSwitcher'
import { goalsNow, sampleGoalResults } from './bot-goals.test-fixture'

const unseenProposal = { active: 3, proposals: 1, newestProposalAt: goalsNow, suggestions: 0 }

beforeEach(() => {
  Reflect.set(window, 'api', { runtime: {} })
  useAppStore.setState(botPanelPage(true, null))
  stubBotPanel(
    { workers: [], inProgress: [], completed: [], automations: [], waits: [] },
    cos,
    [],
    [],
    sampleGoalResults
  )()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('sets the two views on one hairline, with nothing that changes width', () => {
  const onView = vi.fn()
  render(<BotPanelViewSwitcher bot={cos} view="items" onView={onView} summary={unseenProposal} />)
  const row = screen.getByRole('radiogroup', { name: 'Show items or goals' })
  const items = screen.getByRole('radio', { name: 'Items' })
  const goals = screen.getByRole('radio', { name: /Goals/ })
  expect(row.dataset.variant).toBe('underline')
  expect(row.parentElement?.classList.contains('border-b')).toBe(true)
  expect([...row.classList].filter((name) => /^(?:bg|p)-/.test(name))).toEqual([])
  for (const [view, words] of [
    [items, 'Items'],
    [goals, 'Goals']
  ] as const) {
    const label = view.querySelector<HTMLElement>('[data-slot="weight-stable-label"]')
    expect(label?.dataset.label).toBe(words)
    expect(label?.style.getPropertyValue('--weight-reserve')).toBe('500')
  }
  // The dot hangs beside the label, out of the row's flow, and is read out as a word.
  expect(goals.textContent).toBe('GoalsNew')
  expect(goals.querySelector('[aria-hidden]')?.classList.contains('absolute')).toBe(true)

  // Pressing the view that is on keeps it.
  fireEvent.click(items)
  expect(onView).not.toHaveBeenCalled()
  fireEvent.click(goals)
  expect(onView.mock.calls).toEqual([['goals']])
})

it('shows no dot while Goals is open or when nothing is new', () => {
  const { rerender } = render(
    <BotPanelViewSwitcher bot={cos} view="goals" onView={() => {}} summary={unseenProposal} />
  )
  expect(screen.getByRole('radio', { name: 'Goals' }).textContent).toBe('Goals')
  rerender(<BotPanelViewSwitcher bot={cos} view="items" onView={() => {}} summary={undefined} />)
  expect(screen.getByRole('radio', { name: 'Goals' }).textContent).toBe('Goals')
})
