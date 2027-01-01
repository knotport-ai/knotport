import { expect, it, vi } from 'vitest'
import type { GoalRollupCard } from '../../../shared/bots/bot-goal-rollup-cards'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { OwnerNotice } from '../../runtime/push/notifications/owner-notice'
import type { AlertFate } from '../../runtime/push/notifications/runtime-mobile-notification-controller'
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

function alerting(
  briefing: GoalRollupCard,
  over: Parameters<typeof makeTestBot>[0] = {},
  deadlines: Parameters<typeof alertGoalBriefing>[3]['deadlines'] = new Map(),
  fate?: AlertFate
) {
  const dispatchOwnerNotice = vi.fn(async (_notice: OwnerNotice) => fate)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the alert reads only these three.
  const runtime = {
    isWorkspaceNotificationMuted: () => false,
    dispatchOwnerNotice,
    requireStore: () => ({ getSettings: () => ({ notifications: {} }) })
  } as unknown as KnotportRuntimeService
  const superagent = makeTestBot({ id: 'maple', ...over })
  const settled = alertGoalBriefing(runtime, superagent, briefing, { deadlines })
  return { settled, notices: dispatchOwnerNotice.mock.calls.map(([notice]) => notice) }
}
const alertsOf = (...asked: Parameters<typeof alerting>) => alerting(...asked).notices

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

it.each<[AlertFate | undefined, boolean]>([
  ['held', true],
  ['sent', true],
  ['none', true],
  [undefined, true],
  ['failed', false]
])('is owed still only when it neither went out nor waits: %s', async (fate, settled) => {
  expect(await alerting(card({}), {}, undefined, fate).settled).toBe(settled)
  // With nothing or nobody to tell, there is nothing to try again.
  expect(await alerting(card({ rows: [] }), {}, undefined, fate).settled).toBe(true)
  expect(await alerting(card({}), { paused: true }, undefined, fate).settled).toBe(true)
})

it('names each proposal it is for, so each can be let go as it is answered', () => {
  const typo = ref('Docs', 'typo', 'Fix a typo')
  const briefing = card({
    rows: [{ ...guide, also: [typo] }],
    more: [slow],
    filtered: [{ ...ref('Ops', 'log', 'Rotate the logs'), reason: 'routine' }]
  })
  const deadlines = new Map([
    ['typo', { deadlineAt: 30, tellBy: 7 }],
    ['slow', { deadlineAt: 20, tellBy: 9 }]
  ])
  const [notice] = alertsOf(briefing, {}, deadlines)
  expect(notice).toMatchObject({
    body: 'Update the setup guide, and 3 more',
    attention: {
      deadlineAt: 20,
      tellBy: 7,
      briefing: {
        rollupId: 'ru-1',
        briefing: 'morning',
        proposals: [
          { id: 'guide', title: 'Update the setup guide', botName: 'Docs' },
          { id: 'typo', deadlineAt: 30, tellBy: 7 },
          { id: 'slow', deadlineAt: 20, tellBy: 9, botName: 'API' },
          { id: 'log', aside: true }
        ]
      }
    }
  })
})
