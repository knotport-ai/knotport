// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BotPanelFrame,
  botPanelPage,
  fixtureCos as cos,
  stubBotPanel
} from '@/component-fixtures/fixture-bot-panel'
import * as catalog from '@/lib/bot-catalog'
import * as hosts from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../../shared/bots/chief-of-staff-policy'
import type { BotActivity } from '../../../../../shared/bots/bot-activity-model'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { botItemSnoozePresets } from '../../../../../shared/bots/bot-item-snooze'
import { canMakeOngoingGoal } from '../items/BotItemOngoingGoal'
import { showBotPanelView } from '../use-bot-panel-memory'
import { BotGoalAutonomyMenu } from './BotGoalAutonomyMenu'
import { BotProposalCard } from './BotProposalCard'
import { firstWeekDaysLeft } from './bot-goal-copy'
import {
  ciGoal,
  flakyProposal,
  goalsNow,
  newGoal,
  sampleGoalResults,
  sampleGoals
} from './bot-goals.test-fixture'

const activity: BotActivity = {
  workers: [],
  inProgress: [],
  completed: [],
  automations: [],
  waits: [],
  goals: { active: 3, proposals: 1, newestProposalAt: goalsNow, suggestions: 1 }
}

beforeEach(() => {
  Reflect.set(window, 'api', { runtime: {} })
  useAppStore.setState(botPanelPage(true, null))
  stubBotPanel(activity, cos, [], [], sampleGoalResults)()
})

afterEach(() => {
  cleanup()
  showBotPanelView(cos.id, 'items')
  vi.restoreAllMocks()
})

const panel = (): React.JSX.Element => (
  <TooltipProvider>
    <BotPanelFrame />
  </TooltipProvider>
)

it('switches between items and goals, and remembers it for the bot', async () => {
  const first = render(panel())
  const goals = await screen.findByRole('radio', { name: /Goals/ })
  await waitFor(() => expect(goals.textContent).toBe('Goals11 proposal waitingNew'))
  fireEvent.click(goals)
  expect(await screen.findByText('Keep CI on main green')).toBeTruthy()
  expect(screen.getByText('Triage new issues in the API project')).toBeTruthy()
  first.unmount()
  render(panel())
  expect(await screen.findByText('Keep CI on main green')).toBeTruthy()
  // Seen now, so it is no longer new when Items is back. It still waits.
  fireEvent.click(screen.getByRole('radio', { name: 'Items' }))
  expect(screen.getByRole('radio', { name: /Goals/ }).textContent).toBe('Goals11 proposal waiting')
})

it('lowers a goal at once and asks before raising it', () => {
  const onChange = vi.fn()
  const lower = render(<BotGoalAutonomyMenu goal={ciGoal} onChange={onChange} />)
  const open = (): void => {
    fireEvent.keyDown(screen.getByRole('button', { name: /What this goal may do/ }), {
      key: 'Enter'
    })
  }
  open()
  fireEvent.click(screen.getByRole('menuitem', { name: /Observe/ }))
  expect(onChange).toHaveBeenLastCalledWith({ autonomy: 'observe' })
  open()
  fireEvent.click(screen.getByRole('menuitem', { name: /Auto-handle low risk/ }))
  expect(onChange).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Allow' }))
  expect(onChange).toHaveBeenLastCalledWith({
    autonomy: 'auto_safe',
    allowedActions: ['item_manage', 'memory_write']
  })
  lower.unmount()
  // In its first week the choice shows with the day it begins.
  render(<BotGoalAutonomyMenu goal={newGoal} onChange={onChange} />)
  expect(screen.getByRole('button').textContent).toMatch(/Auto-handle low risk· from /)
})

it('sends each answer, and asks before a watching goal may draft', async () => {
  const call = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
  const card = (autonomy: 'observe' | 'prep') => (
    <BotProposalCard bot={cos} proposal={flakyProposal} autonomy={autonomy} now={goalsNow} />
  )
  const answered = (response: string, more = {}): void =>
    expect(call).toHaveBeenLastCalledWith(cos, 'bots.proposals.respond', {
      botId: cos.id,
      proposalId: flakyProposal.id,
      response,
      ...more
    })
  const choose = (name: RegExp): void => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name }))
  }
  for (const [name, response] of [
    ['Go ahead', 'accept'],
    ['Not now', 'not_now'],
    [/^Less like this/, 'less_like_this'],
    [/^Start & auto-draft next time/, 'auto_draft_next']
  ] as const) {
    const shown = render(card('prep'))
    if (typeof name === 'string') {
      fireEvent.click(screen.getByRole('button', { name }))
    } else {
      choose(name)
    }
    answered(response)
    shown.unmount()
  }
  render(card('observe'))
  call.mockClear()
  choose(/^Start & auto-draft next time/)
  expect(call).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Go ahead and allow drafts' }))
  answered('auto_draft_next', { allowDrafts: true })
})

it('snoozes the item that carries a proposal in one click, and says until when', async () => {
  const call = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
  const card = (snoozedUntil: number | null, item = true) => {
    const { item: _item, ...rest } = flakyProposal
    const proposal = item ? { ...rest, item: { snoozedUntil, othersLastEventId: 'e7' } } : rest
    return <BotProposalCard bot={cos} proposal={proposal} autonomy="prep" now={goalsNow} />
  }
  const shown = render(card(null))
  fireEvent.click(screen.getByRole('button', { name: 'Snooze' }))
  expect(call).toHaveBeenLastCalledWith(cos, 'bots.items.owner.snooze', {
    botId: cos.id,
    items: [{ item: flakyProposal.itemUid, othersLastEventId: 'e7' }],
    until: botItemSnoozePresets(goalsNow).find(({ id }) => id === 'tomorrow')?.at
  })
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Go ahead' })).toHaveProperty('disabled', false)
  )
  shown.rerender(card(goalsNow + 86_400_000))
  expect(screen.getByText(/^Snoozed until /)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Snooze' })).toBeNull()
  // Nothing to snooze once its item stopped asking.
  shown.rerender(card(null, false))
  expect(screen.queryByRole('button', { name: 'Snooze' })).toBeNull()
})

it('counts a first week as seven days at most, whichever minute the clock is at', () => {
  const day = 86_400_000
  expect(firstWeekDaysLeft(goalsNow + 7 * day, goalsNow - 60_000)).toBe(7)
  expect(firstWeekDaysLeft(goalsNow + 7 * day, goalsNow)).toBe(7)
  expect(firstWeekDaysLeft(goalsNow + 5.5 * day, goalsNow)).toBe(6)
  expect(firstWeekDaysLeft(goalsNow + 1, goalsNow)).toBe(1)
  expect(firstWeekDaysLeft(goalsNow - 1, goalsNow)).toBe(1)
})

it('says in one line when new signals could not be read', async () => {
  const results = {
    ...sampleGoalResults,
    'bots.goals.list': { ...sampleGoals, trouble: { retryAt: goalsNow + 600_000 } }
  }
  stubBotPanel(activity, cos, [], [], results)()
  showBotPanelView(cos.id, 'goals')
  render(panel())
  expect(
    await screen.findByText(/^Could not go through new signals\. Trying again \d/)
  ).toBeTruthy()
})

it('offers an ongoing goal only for the owner’s finished items', () => {
  const done = makeTestBotItem(1, { status: 'done' })
  expect(canMakeOngoingGoal(cos, done)).toBe(true)
  expect(canMakeOngoingGoal(cos, makeTestBotItem(2))).toBe(false)
  const peoples = { ...cos, itemsPeopleScope: 'chat' }
  expect(canMakeOngoingGoal(peoples, done)).toBe(false)
})

it('says which Superagent a bot’s proposals go to, and marks none of them new here', async () => {
  const maple = {
    ...cos,
    id: 'bot-maple',
    name: 'Maple',
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
  }
  vi.spyOn(catalog, 'useBots').mockReturnValue([cos, maple])
  render(panel())
  const goals = await screen.findByRole('radio', { name: /Goals/ })
  fireEvent.click(goals)
  expect(await screen.findByText(/Routed to Maple$/)).toBeTruthy()
  expect(await screen.findByText('Keep CI on main green')).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: 'Items' }))
  // They wait here too, as the line says; only the briefing calls them new.
  expect(goals.textContent).toBe('Goals11 proposal waiting')
})

it('snoozes a proposal in a briefing without an item to snooze', async () => {
  const call = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
  const { item: _item, ...briefed } = flakyProposal
  const proposal = { ...briefed, itemUid: null, rollupId: 'ru-1', snoozedUntil: null }
  const card = (snoozedUntil: number | null): React.JSX.Element => (
    <BotProposalCard
      bot={cos}
      proposal={{ ...proposal, snoozedUntil }}
      autonomy="prep"
      now={goalsNow}
    />
  )
  const { rerender } = render(card(null))
  fireEvent.click(screen.getByRole('button', { name: 'Snooze' }))
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(cos, 'bots.proposals.snooze', {
      botId: cos.id,
      proposalId: flakyProposal.id,
      until: expect.any(Number)
    })
  )
  rerender(card(goalsNow + 3_600_000))
  expect(screen.getByText(/^Snoozed until/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Snooze' })).toBeNull()
})
