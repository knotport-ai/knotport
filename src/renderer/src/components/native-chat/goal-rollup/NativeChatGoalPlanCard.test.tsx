// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import { setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { noteBotHostCameBack } from '@/lib/bot-host-link-read'
import * as hosts from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { GoalPlanConfirmation, GoalPlanView } from '../../../../../shared/bots/bot-goal-plans'
import { botFailure } from '../../../../../shared/bots/bot-failure-copy'
import * as itemOpen from '../../bots/items/bot-item-open'
import { NativeChatGoalPlanCard } from './NativeChatGoalPlanCard'
import { docsBot, planAs, planCard, rollupBots, superagent } from './goal-rollup.test-fixture'

let plan: GoalPlanView | null
let readable = true
/** Holds every read back until it settles. */
let reading: Promise<void> = Promise.resolve()
let confirmPlan: () => Promise<GoalPlanConfirmation>
const calls: [method: string, params: unknown][] = []

const answered = {
  reply: { state: 'accepted' as const, itemUid: 'item-reply' },
  retry: { state: 'accepted' as const, itemUid: 'item-retry', start: 'starting' as const },
  guide: { state: 'accepted' as const, itemUid: 'item-guide', start: 'failed' as const },
  slow: { state: 'declined' as const },
  notes: { snoozedUntil: 1e15 }
}

beforeEach(() => {
  plan = planAs('waiting')
  readable = true
  reading = Promise.resolve()
  calls.length = 0
  confirmPlan = async () => ({ outcome: 'confirmed', plan: planAs('confirmed', answered) })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(catalog, 'useBots').mockReturnValue(rollupBots)
  vi.spyOn(hosts, 'callBotRpc').mockImplementation(async (_bot, method, params) => {
    if (method === 'bots.proposals.plan') {
      const kept = plan
      await reading
      if (!readable) {
        throw new Error('No answer')
      }
      return { plan: kept }
    }
    calls.push([method, params])
    return confirmPlan()
  })
})

const hostIs = (state: 'live' | 'offline'): void =>
  act(() => void setBotHostListing({ hosts: [{ hostId: 'local', state }], updateNeeded: [] }))

afterEach(() => {
  cleanup()
  hostIs('live')
  vi.restoreAllMocks()
})

const card = (shown = planCard): React.JSX.Element => (
  <TooltipProvider>
    <NativeChatGoalPlanCard card={shown} timestamp={null} fallback="The host’s line" />
  </TooltipProvider>
)
const waitingConfirm = async (): Promise<HTMLElement> => {
  const button = await screen.findByRole('button', { name: 'Confirm' })
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
  return button
}
const line = (title: string): ReturnType<typeof within> =>
  within(screen.getByText(title).closest('li')!)
const hostChanges = (botId: string): void =>
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['lookAround'], botIds: [botId] }))

it('shows the whole of what each yes would do before anything is confirmed', async () => {
  render(card())
  await waitingConfirm()
  expect(screen.getAllByRole('listitem')).toHaveLength(5)
  const retry = line('Fix the retry loop in the sync job')
  expect(
    retry.getByText(/^Will do: Stop retrying a page after three tries, add a test/)
  ).toBeTruthy()
  expect(retry.getByText(/acme\/api · fix\/sync-retry · a draft pull request/)).toBeTruthy()
  expect(
    retry.getByText('Answered together: Stop the sync job from retrying forever · Release')
  ).toBeTruthy()
  expect(calls).toEqual([])
})

/** What the host answers when the bot that would start is paused. */
const pausedRefusal = () =>
  new RuntimeRpcCallError({
    id: '1',
    ok: false,
    error: {
      code: 'invalid_argument',
      message: 'paused',
      data: { botFailure: botFailure('proposalBotPaused', { bot: 'Docs' }) }
    },
    _meta: { runtimeId: 'r' }
  })

it('names the bot each yes would start, before and after it is confirmed', async () => {
  const handed = { reply: { assigneeBotId: docsBot.id } }
  plan = planAs('waiting', handed)
  confirmPlan = async () => ({
    outcome: 'confirmed',
    plan: planAs('confirmed', { reply: { ...answered.reply, ...handed.reply } })
  })
  const opened = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  const home = vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
  const assignee = { botId: docsBot.id, botName: docsBot.name }
  const actions = planCard.actions.map((action) =>
    action.id === 'reply' ? { ...action, assignee } : action
  )
  render(card({ ...planCard, actions }))
  const confirm = await waitingConfirm()
  const reply = 'Draft a reply about the export limit'
  expect(line(reply).getByText(/a reply for you to send · Docs starts on it/)).toBeTruthy()
  fireEvent.click(confirm)
  expect(await screen.findByRole('group', { name: 'Your answers' })).toBeTruthy()
  fireEvent.click(line(reply).getByRole('button', { name: 'Open' }))
  await waitFor(() => expect(opened).toHaveBeenCalledWith(docsBot, 'item-reply'))
  expect(home).toHaveBeenCalledWith(docsBot)
})

it('says which bot is paused when that is why a plan did not go through', async () => {
  const said = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
  confirmPlan = () => Promise.reject(pausedRefusal())
  render(card())
  fireEvent.click(await waitingConfirm())
  await waitFor(() =>
    expect(said).toHaveBeenCalledWith('Docs is paused, so it can’t start on this. Resume it first.')
  )
})

it('confirms the whole plan in one call, and says what each line came to', async () => {
  render(card())
  const confirm = await waitingConfirm()
  act(() => {
    confirm.click()
    confirm.click()
  })
  expect(await screen.findByRole('group', { name: 'Your answers' })).toBeTruthy()
  expect(calls).toEqual([
    ['bots.proposals.confirmPlan', { botId: superagent.id, planId: planCard.planId }]
  ])
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
  const reply = line('Draft a reply about the export limit')
  expect(reply.getByText('Started')).toBeTruthy()
  expect(reply.getByRole('button', { name: 'Open' })).toBeTruthy()
  const retry = line('Fix the retry loop in the sync job')
  expect(retry.getByText('Starting…')).toBeTruthy()
  expect(retry.queryByRole('button', { name: 'Open' })).toBeNull()
  expect(
    line('Update the setup guide for the new sign-in').getByText(
      'Could not start yet, trying again'
    )
  ).toBeTruthy()
  expect(line('Look into the slow orders query').getByText('Passed')).toBeTruthy()
  expect(line('Gather the notes for version 2.4').getByText('Snoozed')).toBeTruthy()
})

it('says which line changed when the host answers none of them', async () => {
  confirmPlan = async () => ({
    outcome: 'changed',
    plan: planAs(
      'changed',
      { reply: { state: 'declined' } },
      { reply: 'settled', slow: 'archived', notes: 'gone', guide: 'changed', retry: 'paused' }
    )
  })
  render(card())
  fireEvent.click(await waitingConfirm())
  expect(
    await screen.findByText(
      'Some of these changed, so nothing was answered. Ask Maple for a new plan.'
    )
  ).toBeTruthy()
  expect(screen.getByRole('group', { name: 'Not confirmed' })).toBeTruthy()
  expect(line('Draft a reply about the export limit').getByText('Passed')).toBeTruthy()
  expect(line('Look into the slow orders query').getByText('Its goal ended')).toBeTruthy()
  expect(line('Gather the notes for version 2.4').getByText('No longer applies')).toBeTruthy()
  expect(line('Update the setup guide for the new sign-in').getByText('Changed since')).toBeTruthy()
  expect(line('Fix the retry loop in the sync job').getByText('Its goal is paused')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

it('never says of a line that did not start that it did, and says why once', async () => {
  const toasted = vi.spyOn(toast, 'error').mockReturnValue('')
  confirmPlan = async () => {
    plan = planAs(
      'confirmed',
      { ...answered, reply: { state: 'presented' } },
      { reply: 'unstarted' }
    )
    throw pausedRefusal()
  }
  render(card())
  fireEvent.click(await waitingConfirm())
  const reply = line('Draft a reply about the export limit')
  await waitFor(() => expect(reply.getByText('Did not start')).toBeTruthy())
  expect(reply.queryByText('Started')).toBeNull()
  expect(line('Look into the slow orders query').getByText('Passed')).toBeTruthy()
  expect(toasted).toHaveBeenCalledExactlyOnceWith(
    'Docs is paused, so it can’t start on this. Resume it first.'
  )
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

it.each([
  ['expired', 'This plan ran out, so nothing was answered. Ask Maple for a new one.'],
  [null, 'This plan is no longer kept. Ask Maple for a new one.']
] as const)('has no Confirm for a plan that is %s', async (standing, says) => {
  plan = standing && planAs(standing)
  render(card())
  expect(await screen.findByText(says)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
})

it('reads again when any bot’s goals change, so an answer given elsewhere takes Confirm away', async () => {
  render(card())
  await waitingConfirm()
  plan = planAs('changed', { guide: { state: 'declined' } }, { guide: 'settled' })
  hostChanges(docsBot.id)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull())
})

it('confirms nothing on a read that failed, and does once it reads again', async () => {
  render(card())
  const confirm = await waitingConfirm()
  readable = false
  hostChanges(docsBot.id)
  expect(await screen.findByText('Could not check how these stand now.')).toBeTruthy()
  expect(confirm.hasAttribute('disabled')).toBe(true)
  fireEvent.click(confirm)
  expect(calls).toEqual([])
  readable = true
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitingConfirm()
})

it('confirms nothing when the first read failed', async () => {
  readable = false
  render(card())
  expect(await screen.findByText('Could not check how these stand now.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true)
})

it('confirms nothing while its computer is offline, and reads again once it is back', async () => {
  render(card())
  const confirm = await waitingConfirm()
  hostIs('offline')
  expect(screen.getByText('Maple’s computer is offline')).toBeTruthy()
  expect(confirm.hasAttribute('disabled')).toBe(true)
  fireEvent.click(confirm)
  expect(calls).toEqual([])
  plan = planAs('confirmed', answered)
  hostIs('live')
  expect(await screen.findByRole('group', { name: 'Your answers' })).toBeTruthy()
})

it('confirms nothing once its computer is back until the plan was read again', async () => {
  render(card())
  const confirm = await waitingConfirm()
  let answer = (): void => {}
  reading = new Promise((resolve) => (answer = resolve))
  // Its events stopped and came back while it stayed listed, so it never showed as offline.
  act(() => {
    noteBotHostCameBack('local')
  })
  expect(confirm.hasAttribute('disabled')).toBe(true)
  fireEvent.click(confirm)
  expect(calls).toEqual([])
  await act(async () => answer())
  await waitingConfirm()
})

it('confirms nothing on a read asked before its computer went away', async () => {
  let answer = (): void => {}
  reading = new Promise((resolve) => (answer = resolve))
  render(card())
  readable = false
  reading = Promise.resolve()
  act(() => {
    noteBotHostCameBack('local')
  })
  const failed = await screen.findByText('Could not check how these stand now.')
  readable = true
  await act(async () => answer())
  expect(failed.isConnected).toBe(true)
  expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true)
})

it('asks how it stands when a Confirm got no answer', async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  confirmPlan = async () => {
    // It went through; only its answer was lost.
    plan = planAs('confirmed', answered)
    throw new Error('Connection lost')
  }
  render(card())
  fireEvent.click(await waitingConfirm())
  expect(await screen.findByRole('group', { name: 'Your answers' })).toBeTruthy()
  expect(calls).toHaveLength(1)
  expect(failure).not.toHaveBeenCalled()
})

it('says so when a Confirm did not go through, and can be pressed again', async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  confirmPlan = () => Promise.reject(new Error('Connection lost'))
  render(card())
  fireEvent.click(await waitingConfirm())
  await waitFor(() => expect(failure).toHaveBeenCalledWith('Could not confirm that. Try again.'))
  await waitingConfirm()
})
