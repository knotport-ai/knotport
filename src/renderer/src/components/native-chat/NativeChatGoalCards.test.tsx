// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import * as hosts from '@/lib/bot-hosts'
import { fixtureCos as cos } from '@/component-fixtures/fixture-bot-panel'
import type { NamedGoal } from '../../../../shared/bots/bot-goal-views'
import type { GoalSuggestion } from '../../../../shared/bots/bot-goals'
import {
  flakyProposal,
  sampleGoalResults,
  sampleGoals,
  sampleSuggestion
} from '../bots/goals/bot-goals.test-fixture'
import { NativeChatGoalConfirmCard } from './NativeChatGoalConfirmCard'
import { NativeChatGoalDigestCard } from './NativeChatGoalDigestCard'

const at = { timestamp: null, fallback: 'The host’s line' }
const confirm = { botId: cos.id, suggestionId: 's', title: 'Triage new issues' }
const digest = {
  botId: cos.id,
  digestId: 'd1',
  proposals: [
    { id: flakyProposal.id, title: flakyProposal.title },
    { id: 'gone', title: 'One its host no longer keeps' }
  ],
  handled: ['Rerun the nightly build'],
  handledCount: 1
}

let state: GoalSuggestion['state'] = 'open'
let namedGoals: NamedGoal[] = []

beforeEach(() => {
  state = 'open'
  namedGoals = []
  vi.spyOn(catalog, 'useBots').mockReturnValue([cos])
  vi.spyOn(hosts, 'callBotRpc').mockImplementation(async (_bot, method) =>
    method === 'bots.goals.list'
      ? {
          ...sampleGoals,
          named: [
            sampleSuggestion({ id: 's', title: confirm.title, state, resolvedAt: Date.now() })
          ],
          namedGoals
        }
      : (sampleGoalResults[method] ?? {})
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const show = (card: React.JSX.Element) => render(<TooltipProvider>{card}</TooltipProvider>)

it('starts a goal only on the owner’s yes', async () => {
  show(<NativeChatGoalConfirmCard card={confirm} {...at} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Start goal' }))
  expect(hosts.callBotRpc).toHaveBeenCalledWith(cos, 'bots.goals.confirm', {
    botId: cos.id,
    suggestionId: 's'
  })
})

it('shows an answer given elsewhere instead of asking again', async () => {
  state = 'enabled'
  show(<NativeChatGoalConfirmCard card={confirm} {...at} />)
  expect(await screen.findByText('On')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Start goal' })).toBeNull()
})

it.each([
  ['active', 'On'],
  ['paused', 'Paused'],
  ['archived', 'Ended']
] as const)('shows the goal it started as it stands: %s', async (status, label) => {
  state = 'enabled'
  namedGoals = [{ suggestionId: 's', id: 'g', title: 'Renamed since', status }]
  show(<NativeChatGoalConfirmCard card={confirm} {...at} />)
  expect(await screen.findByText(label)).toBeTruthy()
  expect(screen.getByText('Renamed since')).toBeTruthy()
  expect(screen.queryByText(confirm.title)).toBeNull()
  expect(screen.queryByText(/^Since /) === null).toBe(status === 'archived')
})

it('answers a digest’s proposals in place', async () => {
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
  expect(hosts.callBotRpc).toHaveBeenCalledWith(cos, 'bots.proposals.respond', {
    botId: cos.id,
    proposalId: flakyProposal.id,
    response: 'not_now'
  })
  expect(screen.getByText('One its host no longer keeps')).toBeTruthy()
  expect(screen.getByText(/Rerun the nightly build/)).toBeTruthy()
})

it('shows the host’s line for a bot this window doesn’t list', () => {
  vi.spyOn(catalog, 'useBots').mockReturnValue([])
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  expect(screen.getByText('The host’s line')).toBeTruthy()
})
