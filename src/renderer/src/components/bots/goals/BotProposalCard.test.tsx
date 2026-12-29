// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureCos as cos } from '@/component-fixtures/fixture-bot-panel'
import * as hosts from '@/lib/bot-hosts'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import type { GoalAutonomy } from '../../../../../shared/bots/bot-goals'
import { BotProposalCard } from './BotProposalCard'
import { flakyProposal, goalsNow, sampleProposal } from './bot-goals.test-fixture'

beforeEach(() => {
  vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const show = (proposal: GoalProposalView = flakyProposal, autonomy: GoalAutonomy | null = 'prep') =>
  render(<BotProposalCard bot={cos} proposal={proposal} autonomy={autonomy} now={goalsNow} />)

const openMore = (): void => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' })
}

it('keeps three answers in the row and the two that change what comes next behind ···', () => {
  show()
  const row = screen.getAllByRole('button').map((button) => button.textContent)
  expect(row).toEqual(['Why? · 4 linked signals', 'Go ahead', 'Not now', 'Snooze', ''])
  openMore()
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'Start & auto-draft next time' +
      'Starts this now, and pre-builds drafts in a worktree for future matches',
    'Less like this' + 'Show fewer proposals on this topic'
  ])
})

it('offers no second start once its draft is ready', () => {
  show(sampleProposal({ id: 'ready', title: 'Reply', prepState: 'ready' }))
  expect(screen.getByRole('button', { name: 'View draft' })).toBeTruthy()
  openMore()
  expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  expect(screen.getByRole('menuitem', { name: /^Less like this/ })).toBeTruthy()
})

it.each(['observe', null] as const)(
  'asks in place before a goal at %s may draft, and can go back',
  (autonomy) => {
    show(flakyProposal, autonomy)
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Start & auto-draft next time/ }))
    const question = screen.getByRole('group', { name: /^Start this one, and let this goal/ })
    // The answers it replaced held focus.
    expect(document.activeElement).toBe(question)
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy()
    expect(hosts.callBotRpc).not.toHaveBeenCalled()
  }
)

it.each(['Back', 'Escape'] as const)(
  'hands focus back to the menu it was chosen in, on %s',
  async (way) => {
    show(flakyProposal, 'observe')
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Start & auto-draft next time/ }))
    const back = screen.getByRole('button', { name: 'Back' })
    back.focus()
    if (way === 'Back') {
      fireEvent.click(back)
    } else {
      // Taken here, so the pane around it does not act on it too.
      expect(fireEvent.keyDown(back, { key: 'Escape' })).toBe(false)
    }
    const more = screen.getByRole('button', { name: 'More' })
    expect(document.activeElement).toBe(more)
    // The closed menu settles its own focus a moment later, and must not move it again.
    await act(() => new Promise((done) => setTimeout(done, 0)))
    expect(document.activeElement).toBe(more)
    expect(hosts.callBotRpc).not.toHaveBeenCalled()
  }
)

it('sends nothing from a menu left open while its host went away', () => {
  const card = (offline: boolean): React.JSX.Element => (
    <BotProposalCard
      bot={cos}
      proposal={flakyProposal}
      autonomy="prep"
      now={goalsNow}
      offline={offline}
    />
  )
  const { rerender } = render(card(false))
  openMore()
  rerender(card(true))
  for (const item of screen.getAllByRole('menuitem')) {
    expect(item.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(item)
  }
  expect(hosts.callBotRpc).not.toHaveBeenCalled()
})

it.each([
  ['Less like this', 'less_like_this'],
  ['Start & auto-draft next time', 'auto_draft_next'],
  ['Go ahead', 'accept'],
  ['Not now', 'not_now']
] as const)('sends one answer for two presses of %s in the same moment', (name, response) => {
  show()
  const row = screen.queryByRole('button', { name })
  if (!row) {
    openMore()
  }
  const pressed = row ?? screen.getByRole('menuitem', { name: new RegExp(`^${name}`) })
  // Both before the first one is drawn.
  act(() => {
    pressed.click()
    pressed.click()
  })
  expect(hosts.callBotRpc).toHaveBeenCalledTimes(1)
  expect(hosts.callBotRpc).toHaveBeenCalledWith(
    cos,
    'bots.proposals.respond',
    expect.objectContaining({ response })
  )
})

it('takes another answer once the first could not be sent', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(hosts.callBotRpc).mockRejectedValueOnce(new Error('unreachable'))
  show()
  await act(async () => screen.getByRole('button', { name: 'Not now' }).click())
  fireEvent.click(screen.getByRole('button', { name: 'Go ahead' }))
  expect(hosts.callBotRpc).toHaveBeenCalledTimes(2)
})

const SCOPE = /a draft pull request for you to review/

it.each(['accepted', 'done'] as const)('drops how far it would reach once %s', (state) => {
  show(sampleProposal({ id: state, title: 'Answer it', state }))
  expect(screen.queryByText(SCOPE)).toBeNull()
})

it.each(['declined', 'expired', 'withdrawn', 'candidate', 'queued', 'presented'] as const)(
  'still says how far it would reach while %s',
  (state) => {
    show(sampleProposal({ id: state, title: 'Answer it', state }))
    expect(screen.getByText(SCOPE)).toBeTruthy()
  }
)

it.each([
  ['starting', 'Starting…'],
  ['failed', 'Could not start yet, trying again']
] as const)(
  'still says how far it would reach, with no tick, while its start is %s',
  (start, says) => {
    show(sampleProposal({ id: start, title: 'Answer it', state: 'accepted', start }))
    expect(screen.getByText(says).querySelector('svg')).toBeNull()
    expect(screen.getByText(SCOPE)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Go ahead' })).toBeNull()
  }
)

it('steps an answered proposal back: a quiet title, how it ended, and nothing to decide', () => {
  const { rerender } = show(sampleProposal({ id: 's', title: 'Answer it', state: 'accepted' }))
  const title = screen.getByText('Answer it')
  expect(title.className).toContain('font-normal')
  expect(title.className).toContain('text-muted-foreground')
  const outcome = screen.getByText('Started')
  expect(outcome.querySelector('svg')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Go ahead' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
  rerender(
    <BotProposalCard
      bot={cos}
      proposal={sampleProposal({ id: 's', title: 'Answer it', state: 'declined' })}
      autonomy="prep"
      now={goalsNow}
    />
  )
  // Passed over is not a tick.
  expect(screen.getByText('Passed').querySelector('svg')).toBeNull()
})

it('draws no box, and takes its text size from the surface it is on', () => {
  show()
  const card = screen.getByRole('article', { name: flakyProposal.title })
  expect(card.className).not.toMatch(/(^|\s)(bg-|border|rounded|px-|shadow)/)
  expect(card.innerHTML).not.toMatch(/text-\[1\d/)
  const title = screen.getByText(flakyProposal.title)
  expect(title.className).toMatch(/(^|\s)text-sm(\s|$)/)
  expect(title.className).toContain('font-medium')
})
