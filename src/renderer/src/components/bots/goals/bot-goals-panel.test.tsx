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
import * as hosts from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { BotActivity } from '../../../../../shared/bots/bot-activity-model'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { canMakeOngoingGoal } from '../items/BotItemOngoingGoal'
import { showBotPanelView } from '../use-bot-panel-memory'
import { BotGoalAutonomyMenu } from './BotGoalAutonomyMenu'
import { BotProposalCard } from './BotProposalCard'
import {
  ciGoal,
  flakyProposal,
  goalsNow,
  newGoal,
  sampleGoalResults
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
  // An unseen proposal is a dot, never a number.
  await waitFor(() => expect(goals.textContent).toBe('GoalsNew'))
  fireEvent.click(goals)
  expect(await screen.findByText('Keep CI on main green')).toBeTruthy()
  expect(screen.getByText('Triage new issues in the API project')).toBeTruthy()
  first.unmount()
  render(panel())
  expect(await screen.findByText('Keep CI on main green')).toBeTruthy()
  // Seen now, so the dot is gone when Items is back.
  fireEvent.click(screen.getByRole('radio', { name: 'Items' }))
  expect(screen.getByRole('radio', { name: /Goals/ }).textContent).toBe('Goals')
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
  for (const [name, response] of [
    ['Start', 'accept'],
    ['Not now', 'not_now'],
    ['Less like this', 'less_like_this'],
    ['Prepare drafts next time', 'auto_draft_next']
  ] as const) {
    const shown = render(card('prep'))
    fireEvent.click(screen.getByRole('button', { name }))
    answered(response)
    shown.unmount()
  }
  render(card('observe'))
  call.mockClear()
  fireEvent.click(screen.getByRole('button', { name: 'Prepare drafts next time' }))
  expect(call).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Start and allow drafts' }))
  answered('auto_draft_next', { allowDrafts: true })
})

it('offers an ongoing goal only for the owner’s finished items', () => {
  const done = makeTestBotItem(1, { status: 'done' })
  expect(canMakeOngoingGoal(cos, done)).toBe(true)
  expect(canMakeOngoingGoal(cos, makeTestBotItem(2))).toBe(false)
  const peoples = { ...cos, itemsPeopleScope: 'chat' }
  expect(canMakeOngoingGoal(peoples, done)).toBe(false)
})
