import { expect, it, vi } from 'vitest'
import type { GoalRollupCard } from '../../../shared/bots/bot-goal-rollup-cards'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { makeTestBot } from '../bot.test-fixture'
import { alertGoalBriefing } from './goal-briefing-notice'

const ref = (botName: string, id: string, title: string) => ({
  botId: botName.toLowerCase(),
  botName,
  id,
  title
})
const guide = ref('Docs', 'guide', 'Update the setup guide')
const slow = ref('API', 'slow', 'Look into the slow query')

const card = (over: Partial<GoalRollupCard>): GoalRollupCard => ({
  botId: 'maple',
  rollupId: 'ru-1',
  briefing: 'morning',
  rows: [guide],
  more: [],
  filtered: [],
  waiting: 0,
  handled: [],
  handledCount: 0,
  ...over
})

function alertsOf(briefing: GoalRollupCard, over: Parameters<typeof makeTestBot>[0] = {}) {
  const dispatchOwnerNotice = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the alert reads only these three.
  const runtime = {
    isWorkspaceNotificationMuted: () => false,
    dispatchOwnerNotice,
    requireStore: () => ({ getSettings: () => ({ notifications: {} }) })
  } as unknown as KnotportRuntimeService
  alertGoalBriefing(runtime, makeTestBot({ id: 'maple', ...over }), briefing)
  return dispatchOwnerNotice.mock.calls.map(([notice]) => notice)
}

it('alerts once for a briefing, however many bots it lists', () => {
  expect(alertsOf(card({ more: [slow] }))).toEqual([
    expect.objectContaining({
      id: 'goal-briefing:ru-1',
      title: 'Morning briefing',
      body: 'Update the setup guide, and 1 more'
    })
  ])
  expect(alertsOf(card({ briefing: 'afternoon' }))).toEqual([
    expect.objectContaining({ title: 'Afternoon briefing', body: 'Update the setup guide' })
  ])
})

it('names the bot when one could not wait for the briefing', () => {
  expect(alertsOf(card({ briefing: 'urgent' }))).toEqual([
    expect.objectContaining({ title: 'Docs found something urgent' })
  ])
})

it('stays quiet when only filtered ones came, or the Superagent’s alerts are off', () => {
  const quiet = card({ rows: [], filtered: [{ ...slow, reason: 'routine' }] })
  expect(alertsOf(quiet)).toEqual([])
  expect(alertsOf(card({}), { paused: true })).toEqual([])
  const { notifications } = makeTestBot({})
  expect(
    alertsOf(card({}), { notifications: { ...notifications, needsPermission: false } })
  ).toEqual([])
})
