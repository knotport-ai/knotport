// What waited, on its way to phones whose owner chose what each may ring for: the real exits and the real
// push dispatcher, up to the gateway.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../shared/attention/attention-settings'
import { getDefaultNotificationSettings } from '../../shared/notifications/notification-settings-defaults'
import type { MobileNotificationDispatchEvent } from '../runtime/push/notifications/mobile-notification-event'
import type { MobileNotificationEvent } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import { RuntimeMobileNotificationController } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import { PushDispatcher } from '../runtime/push/push-dispatcher'
import type { PushGatewayClient, PushSendResult } from '../runtime/push/push-gateway-client'
import { phoneEventOf } from '../runtime/push/notifications/owner-notice-exits'
import { briefingWords } from '../bots/goals/goal-briefing-words'
import { alertOfNotice, alertOfPhoneEvent, alertOfWindowRequest, noticeOfHeld } from './alert-of'
import { soonestOf, type AttentionAlert, type BriefedProposal } from './attention-alert'
import type { AttentionHost } from './attention-host'
import {
  attentionNight,
  cardIds,
  HOUR,
  MINUTE,
  MORNING,
  NIGHT,
  NOON,
  pushService,
  question,
  type AttentionNight
} from './attention-night.test-fixture'
import { insert } from './attention.test-fixture'

/** One phone rings for everything, the other only when an agent needs an answer. */
const PHONES = { all: false, asked: true }

let night: AttentionNight
let controller: RuntimeMobileNotificationController
/** What each phone was pushed: how it reads, and as what. */
let rang: Record<string, string[]>
/** What everyone with an open connection was told. */
let told: MobileNotificationEvent[]
let reachable: boolean
/** What the gateway says instead of taking it, for the phones named. */
let refuses: Record<string, 'error' | 'rate_limited'>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  night = attentionNight()
  rang = { all: [], asked: [] }
  told = []
  reachable = true
  refuses = {}
  connect()
  night.send = (notices, by, took) =>
    controller.deliverHeld(notices, by, getDefaultNotificationSettings(), took)
  night.pushedSince = (notice) => controller.pushedSince(notice)
  goTo(NIGHT)
})
afterEach(() => {
  night.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The app and its way to the phones, which remembers nothing of an earlier one. */
function connect(): void {
  const send: PushGatewayClient['send'] = async ({ registrationIds, notification }) => {
    if (!reachable) {
      return { ok: false, reason: 'unreachable' }
    }
    const results = registrationIds.map((registrationId): PushSendResult => ({
      registrationId,
      status: refuses[registrationId] ?? 'queued'
    }))
    for (const { registrationId } of results.filter(({ status }) => status === 'queued')) {
      const { source, agentState, body } = notification
      rang[registrationId]!.push([source, agentState, body].filter(Boolean).join(' | '))
    }
    return { ok: true, results }
  }
  const devices = Object.entries(PHONES).map(([phone, onlyWhenAgentNeedsInput]) => ({
    deviceId: phone,
    pushRegistration: {
      registrationId: phone,
      tokenDigest: phone,
      filter: { onlyWhenDesktopAway: false, onlyWhenAgentNeedsInput },
      expiresAt: NIGHT * 2
    }
  }))
  const dispatcher = new PushDispatcher({
    client: { send },
    registry: { listDevices: () => devices, setPushRegistration: () => true },
    scheduleRetry: (run) => run()
  })
  dispatcher.start()
  controller = new RuntimeMobileNotificationController()
  controller.onDispatched((event) => told.push(event))
  controller.setPushRegistrar(pushService((...pushed) => dispatcher.enqueue(...pushed)))
}

/** The app starts again, and knows no more than what is on disk. */
function startAgain(): AttentionHost {
  const host = night.restart()
  connect()
  controller.useAttention(host)
  return host
}

function goTo(now: number): void {
  night.now = now
  vi.setSystemTime(now)
}

/** Agents and bots told these at night, and it is morning. */
async function morningAfter(
  ...events: Partial<MobileNotificationDispatchEvent>[]
): Promise<AttentionHost> {
  const host = await night.knowing()
  controller.useAttention(host)
  for (const [index, over] of events.entries()) {
    const id = `turn-${index}`
    const event: MobileNotificationDispatchEvent = {
      type: 'notification',
      emittedAt: night.now,
      source: 'agent-task-complete',
      title: id,
      body: '',
      notificationId: id,
      attentionKey: id,
      ...over
    }
    expect(await controller.dispatch(event)).toBe('held')
  }
  expect(rang).toEqual({ all: [], asked: [] })
  goTo(MORNING)
  await host.tick()
  return host
}

const FINISHED = { agentState: 'done' } as const
const DONE = { source: 'agent-task-complete', ...FINISHED } as const
const WAITING = { agentState: 'waiting' } as const
const BOT = { source: 'plugin', title: 'Docs asked you' } as const

it('lets each phone ring for what waited as it would have for each alert', async () => {
  await morningAfter(FINISHED)
  expect(rang).toEqual({ all: ['agent-task-complete | finished | turn-0'], asked: [] })
})

it('counts for each phone only what it would have rung for, once', async () => {
  await morningAfter(FINISHED, BOT, FINISHED)
  expect(rang).toEqual({
    all: ['agent-task-complete | finished | 3 alerts waited for you'],
    asked: ['plugin | Docs asked you']
  })
})

it('rings both for an agent that waits for an answer, and says it is one', async () => {
  await morningAfter(WAITING)
  expect(rang).toEqual({
    all: ['agent-task-complete | needs-input | turn-0'],
    asked: ['agent-task-complete | needs-input | turn-0']
  })
})

it('rings for several that every phone wants as news of no one kind', async () => {
  await morningAfter(WAITING, BOT)
  const both = ['plugin | 2 alerts waited for you']
  expect(rang).toEqual({ all: both, asked: both })
})

it('tries a push again each minute, and tells whoever listens only once', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  // It knows of what a phone may have to take back, which nothing here is.
  controller.configureDismissalStore(night.profile.folder)
  reachable = false
  const host = await morningAfter(FINISHED, BOT)
  const heard = told.length
  goTo(MORNING + MINUTE)
  await host.tick()
  expect(rang).toEqual({ all: [], asked: [] })
  reachable = true
  goTo(MORNING + 2 * MINUTE)
  await host.tick()
  goTo(MORNING + 3 * MINUTE)
  await host.tick()
  expect(rang).toEqual({
    all: ['agent-task-complete | finished | 2 alerts waited for you'],
    asked: ['plugin | Docs asked you']
  })
  expect(told).toHaveLength(heard)
  await controller.closeDismissals()
})

const owedToPhones = (): boolean[] => night.store.state().wakes.map(({ due }) => due.phone)

it.each(['error', 'rate_limited', 'unreachable'] as const)(
  'still owes the phones a card when the owner looks a moment after the gateway said: %s',
  async (answer) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    reachable = answer !== 'unreachable'
    refuses = answer === 'unreachable' ? {} : { all: answer, asked: answer }
    const host = await morningAfter(FINISHED, BOT)
    expect(owedToPhones()).toEqual([true])
    // Opening the settings page looks for what is due, well within the five seconds a phone keeps still.
    goTo(MORNING + 1_000)
    await host.view()
    expect(owedToPhones()).toEqual([true])
    expect(rang).toEqual({ all: [], asked: [] })
    reachable = true
    refuses = {}
    goTo(MORNING + 2_000)
    await host.view()
    await host.tick()
    expect(owedToPhones()).toEqual([false])
    expect(rang).toEqual({
      all: ['agent-task-complete | finished | 2 alerts waited for you'],
      asked: ['plugin | Docs asked you']
    })
  }
)

it.each(['all', 'asked'])(
  'tries only the phone again that the gateway had no room for: %s',
  async (left) => {
    refuses = { [left]: 'rate_limited' }
    const host = await morningAfter(FINISHED, BOT)
    const each = {
      all: ['agent-task-complete | finished | 2 alerts waited for you'],
      asked: ['plugin | Docs asked you']
    }
    expect(rang).toEqual({ ...each, [left]: [] })
    expect(owedToPhones()).toEqual([true])
    goTo(MORNING + MINUTE)
    await host.tick()
    expect(rang).toEqual({ ...each, [left]: [] })
    refuses = {}
    goTo(MORNING + 2 * MINUTE)
    await host.tick()
    expect(owedToPhones()).toEqual([false])
    goTo(MORNING + 3 * MINUTE)
    await host.tick()
    expect(rang).toEqual(each)
  }
)

it('tells the other phone nothing of a card that the first has had for fourteen hours', async () => {
  refuses = { asked: 'rate_limited' }
  const host = await morningAfter(BOT)
  const once = { all: ['plugin | Docs asked you'], asked: [] }
  goTo(MORNING + 14 * HOUR - MINUTE)
  await host.tick()
  expect(owedToPhones()).toEqual([true])
  refuses = {}
  goTo(MORNING + 14 * HOUR)
  await host.tick()
  expect(rang).toEqual(once)
  expect(owedToPhones()).toEqual([false])
})

it('goes to each phone once as an alert goes out alone, however long one of them takes', async () => {
  const host = await night.knowing()
  const deadlineAt = NIGHT + 90 * MINUTE
  const to = { desktop: false, phone: true }
  expect(await host.admits(question('release', { deadlineAt, to, detail: 'Which one?' }))).toBe(
    false
  )
  refuses = { asked: 'rate_limited' }
  for (const minutes of [30, 31, 32]) {
    goTo(NIGHT + minutes * MINUTE)
    await host.tick()
  }
  const once = ['plugin | Which one?']
  expect(rang).toEqual({ all: once, asked: [] })
  expect(night.store.state().waiting).toMatchObject([{ id: 'release', to: { phone: true } }])
  refuses = {}
  goTo(NIGHT + 33 * MINUTE)
  await host.tick()
  expect(rang).toEqual({ all: once, asked: once })
  expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
})

describe('one phone has an alert that goes out alone, and the gateway has no room for the other', () => {
  const PHONE = { desktop: false, phone: true }
  const BOTH = { desktop: true, phone: true }
  /** An owner's quiet ends at two, and the approval runs out five minutes to three. */
  const QUIET_ENDS = NOON + 2 * HOUR
  const RUNS_OUT = QUIET_ENDS + 55 * MINUTE
  const approval = question('approval', {
    category: 'approvals',
    to: PHONE,
    detail: 'Kim asks for access',
    deadlineAt: RUNS_OUT
  })
  const ALONE = 'plugin | Kim asks for access'
  let host: AttentionHost

  beforeEach(async () => {
    goTo(NOON)
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: QUIET_ENDS }
    host = night.start()
    controller.useAttention(host)
    await host.tick()
    refuses = { asked: 'rate_limited' }
  })

  /** Every minute from then on, up to and with this one. */
  async function minutes(from: number, to: number): Promise<void> {
    for (let now = from; now <= to; now += MINUTE) {
      goTo(now)
      await host.tick()
    }
  }

  it('tells the first once and the other as soon as it can, though quiet ends in between', async () => {
    expect(await host.admits(approval)).toBe(false)
    await minutes(QUIET_ENDS - 6 * MINUTE, QUIET_ENDS - MINUTE)
    expect(rang).toEqual({ all: [ALONE], asked: [] })
    await minutes(QUIET_ENDS, QUIET_ENDS + 2 * MINUTE)
    expect(rang).toEqual({ all: [ALONE], asked: [] })
    expect(night.store.state()).toMatchObject({
      waiting: [{ id: 'approval', to: PHONE }],
      wakes: []
    })
    refuses = {}
    await minutes(QUIET_ENDS + 3 * MINUTE, QUIET_ENDS + 5 * MINUTE)
    expect(rang).toEqual({ all: [ALONE], asked: [ALONE] })
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('tells both of the rest that waited, and leaves that one out', async () => {
    await host.admits(approval)
    await host.admits(question('other', { to: PHONE }))
    await minutes(QUIET_ENDS - 5 * MINUTE, QUIET_ENDS)
    refuses = {}
    await minutes(QUIET_ENDS + MINUTE, QUIET_ENDS + 3 * MINUTE)
    const rest = 'plugin | Which one for other?'
    expect(rang.all).toEqual([ALONE, rest])
    expect(rang.asked!.toSorted()).toEqual([ALONE, rest])
    expect(await cardIds(host)).toEqual(['other'])
  })

  it('puts it on a card for both when quiet ends before either has it', async () => {
    refuses = { all: 'error', asked: 'rate_limited' }
    await host.admits(approval)
    await minutes(QUIET_ENDS - 5 * MINUTE, QUIET_ENDS)
    expect(await cardIds(host)).toEqual(['approval'])
    refuses = {}
    await minutes(QUIET_ENDS + MINUTE, QUIET_ENDS + 2 * MINUTE)
    const card = ['plugin | Which one for approval?']
    expect(rang).toEqual({ all: card, asked: card })
  })

  it('gives up on the other once it ran out, with no card for what was told', async () => {
    await host.admits(approval)
    await minutes(QUIET_ENDS - 5 * MINUTE, QUIET_ENDS)
    goTo(RUNS_OUT)
    await host.tick()
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    refuses = {}
    goTo(RUNS_OUT + MINUTE)
    await host.tick()
    expect(rang).toEqual({ all: [ALONE], asked: [] })
  })

  it('gives up on the other after fourteen hours when it never runs out', async () => {
    const tellBy = QUIET_ENDS - 5 * MINUTE
    await host.admits({ ...approval, tellBy, deadlineAt: NOON + 48 * HOUR })
    goTo(tellBy)
    await host.tick()
    goTo(tellBy + 14 * HOUR - MINUTE)
    await host.tick()
    expect(night.store.state().waiting).toHaveLength(1)
    goTo(tellBy + 14 * HOUR)
    await host.tick()
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    expect(rang).toEqual({ all: [ALONE], asked: [] })
  })

  it.each([
    ['it ran out', RUNS_OUT, {}],
    [
      'fourteen hours passed',
      QUIET_ENDS - 5 * MINUTE + 14 * HOUR,
      { tellBy: QUIET_ENDS - 5 * MINUTE, deadlineAt: NOON + 48 * HOUR }
    ]
  ])('tells the other nothing when there is room for it just as %s', async (_, at, over) => {
    await host.admits({ ...approval, ...over })
    await minutes(QUIET_ENDS - 5 * MINUTE, QUIET_ENDS)
    goTo(at - MINUTE)
    await host.tick()
    expect(night.store.state().waiting).toHaveLength(1)
    refuses = {}
    goTo(at)
    await host.tick()
    expect(rang).toEqual({ all: [ALONE], asked: [] })
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('tells neither anything more when it runs out just after a restart', async () => {
    await host.admits(approval)
    await minutes(QUIET_ENDS - 5 * MINUTE, QUIET_ENDS - MINUTE)
    expect(rang).toEqual({ all: [ALONE], asked: [] })
    host = startAgain()
    refuses = {}
    await minutes(RUNS_OUT, RUNS_OUT + MINUTE)
    expect(rang).toEqual({ all: [ALONE], asked: [] })
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  describe.each([
    ['as the app runs on', false],
    ['over a restart', true]
  ])('that a banner here had, and neither phone, %s', (_, restarts) => {
    beforeEach(async () => {
      refuses = { all: 'rate_limited', asked: 'rate_limited' }
      const { send } = night
      night.send = (notices, by, took) => (by === 'desktop' ? 'sent' : send(notices, by, took))
      await host.admits({ ...approval, to: BOTH })
      await minutes(QUIET_ENDS - 5 * MINUTE, QUIET_ENDS - MINUTE)
      expect(night.store.state().waiting).toMatchObject([{ to: PHONE }])
      host = restarts ? startAgain() : host
    })

    it('tells the phones nothing when there is room for them just as it runs out', async () => {
      refuses = {}
      await minutes(RUNS_OUT, RUNS_OUT + MINUTE)
      expect(rang).toEqual({ all: [], asked: [] })
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    })

    it('tells them nothing either once it went on a card for them alone', async () => {
      await minutes(QUIET_ENDS, QUIET_ENDS + MINUTE)
      expect(await cardIds(host)).toEqual(['approval'])
      expect(owedToPhones()).toEqual([true])
      host = restarts ? startAgain() : host
      refuses = {}
      await minutes(RUNS_OUT, RUNS_OUT + MINUTE)
      expect(rang).toEqual({ all: [], asked: [] })
      expect(owedToPhones()).toEqual([false])
      expect(await cardIds(host)).toEqual(['approval'])
    })

    it('tells them of it while it can still be answered', async () => {
      refuses = {}
      await minutes(RUNS_OUT - MINUTE, RUNS_OUT)
      const card = ['plugin | Which one for approval?']
      expect(rang).toEqual({ all: card, asked: card })
    })
  })

  describe('and the first had it before its owner wanted quiet', () => {
    const RUNS_OUT_LATER = NOON + 8 * HOUR

    /** The first has it since noon, and its next try, five minutes later, falls in the owner's quiet. */
    async function hadBefore(deadlineAt: number): Promise<void> {
      night.settings = ATTENTION_SETTINGS_DEFAULTS
      const send = () =>
        controller.dispatchOwnerNotice(
          {
            id: 'approval',
            tryOf: 'approval',
            title: 'Kim asks for access',
            body: 'Kim asks for access',
            desktop: false,
            attention: { category: 'approvals', deadlineAt }
          },
          getDefaultNotificationSettings()
        )
      expect(await send()).toBe('failed')
      expect(rang).toEqual({ all: [ALONE], asked: [] })
      night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: QUIET_ENDS }
      goTo(NOON + 5 * MINUTE)
      expect(await send()).toBe('held')
    }

    it('goes on to the other alone', async () => {
      await hadBefore(RUNS_OUT_LATER)
      refuses = {}
      await minutes(QUIET_ENDS - MINUTE, QUIET_ENDS + MINUTE)
      expect(rang).toEqual({ all: [ALONE], asked: [ALONE] })
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    })

    describe.each([
      ['as the app runs on', false],
      ['over a restart', true]
    ])('and there is room for the other only later, %s', (_, restarts) => {
      const FOURTEEN_HOURS = NOON + 14 * HOUR

      async function untilRoom(deadlineAt: number, from: number, to: number): Promise<void> {
        await hadBefore(deadlineAt)
        host = restarts ? startAgain() : host
        refuses = {}
        await minutes(from, to)
      }

      it('tells the other nothing when this computer slept until it had run out', async () => {
        await untilRoom(RUNS_OUT_LATER, RUNS_OUT_LATER, RUNS_OUT_LATER + MINUTE)
        expect(rang).toEqual({ all: [ALONE], asked: [] })
        expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
      })

      it('tells the other nothing fourteen hours after the first had it, not after it waits', async () => {
        await untilRoom(NOON + 48 * HOUR, FOURTEEN_HOURS, FOURTEEN_HOURS + 6 * MINUTE)
        expect(rang).toEqual({ all: [ALONE], asked: [] })
        expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
      })

      it('tells the other up to then', async () => {
        await untilRoom(NOON + 48 * HOUR, FOURTEEN_HOURS - MINUTE, FOURTEEN_HOURS)
        expect(rang.asked).toEqual([ALONE])
      })
    })
  })
})

describe('one phone has a card, and the gateway has no room for the other', () => {
  const PHONE = { desktop: false, phone: true }
  const BOTH = { desktop: true, phone: true }
  /** An owner's quiet ends at two, and the approval runs out at four. */
  const QUIET_ENDS = NOON + 2 * HOUR
  const RUNS_OUT = NOON + 4 * HOUR
  const approval = question('approval', {
    category: 'approvals',
    to: PHONE,
    title: 'Kim asks for access',
    deadlineAt: RUNS_OUT
  })
  const other = question('other', { to: PHONE, title: 'Which name?' })
  const another = question('another', { to: PHONE, title: 'Which day?' })
  const quietly = (): void => void vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let host: AttentionHost

  beforeEach(async () => {
    goTo(NOON)
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: QUIET_ENDS }
    host = night.start()
    controller.useAttention(host)
    await host.tick()
    refuses = { asked: 'rate_limited' }
  })

  /** These waited until quiet ended, and the gateway has room again just as the approval runs out. */
  async function untilItRunsOut(...alerts: AttentionAlert[]): Promise<void> {
    await runsOut(alerts, () => undefined)
  }

  /** The same, and the app starts again right before. */
  async function restartsUntilItRunsOut(...alerts: AttentionAlert[]): Promise<void> {
    await runsOut(alerts, () => {
      host = startAgain()
    })
  }

  async function runsOut(alerts: AttentionAlert[], before: () => void): Promise<void> {
    for (const alert of alerts) {
      expect(await host.admits(alert)).toBe(false)
    }
    for (const now of [QUIET_ENDS, QUIET_ENDS + MINUTE, RUNS_OUT - MINUTE]) {
      goTo(now)
      await host.tick()
    }
    expect(owedToPhones()).toEqual([true])
    before()
    refuses = {}
    for (const now of [RUNS_OUT, RUNS_OUT + MINUTE]) {
      goTo(now)
      await host.tick()
      expect(owedToPhones()).toEqual([false])
    }
    expect(await cardIds(host)).toHaveLength(alerts.length)
  }

  it('tells the other nothing of one that just ran out', async () => {
    await untilItRunsOut(approval)
    expect(rang).toEqual({ all: ['plugin | Kim asks for access'], asked: [] })
  })

  it('tells the other what is left of several', async () => {
    await untilItRunsOut(approval, other)
    expect(rang).toEqual({
      all: ['plugin | 2 alerts waited for you'],
      asked: ['plugin | Which name?']
    })
  })

  it('counts for the other only those that are left', async () => {
    await untilItRunsOut(approval, other, another)
    expect(rang).toEqual({
      all: ['plugin | 3 alerts waited for you'],
      asked: ['plugin | 2 alerts waited for you']
    })
  })

  describe('that a briefing is on', () => {
    const FIRST = { id: 'first', title: 'Fix the guide', botName: 'Docs', deadlineAt: RUNS_OUT }
    const second = (over: Partial<BriefedProposal> = {}): BriefedProposal => ({
      id: 'second',
      title: 'Speed up the build',
      botName: 'Builder',
      ...over
    })
    const briefing = (...proposals: BriefedProposal[]): AttentionAlert => {
      const news = { rollupId: 'rollup', briefing: 'urgent', proposals } as const
      insert(night.profile.goals, 'goals', [
        { id: 'goal', status: 'active', kind: 'default', autonomy: 'observe' }
      ])
      insert(
        night.profile.goals,
        'goal_proposals',
        proposals.map(({ id }) => ({
          id,
          goal_id: 'goal',
          proposal_key: id,
          rollup_id: news.rollupId,
          state: 'presented',
          urgency: 'urgent'
        }))
      )
      return question('briefing', {
        category: 'briefings',
        to: PHONE,
        title: briefingWords(news).title,
        ...soonestOf(proposals),
        target: { briefing: news }
      })
    }
    const says = (botName: string): string =>
      `plugin | ${briefingWords({ briefing: 'urgent', proposals: [{ ...FIRST, botName }] }).title}`

    it.each([
      ['runs out later', { deadlineAt: RUNS_OUT + HOUR }],
      ['never runs out', {}]
    ])('tells the other of the proposal in it that %s', async (_, over) => {
      await untilItRunsOut(briefing(FIRST, second(over)))
      expect(rang).toEqual({ all: [says('Docs')], asked: [says('Builder')] })
    })

    it.each([
      ['ran out too', { deadlineAt: RUNS_OUT }],
      ['was put aside', { aside: true }]
    ] as const)('tells the other nothing when the rest of it %s', async (_, over) => {
      await untilItRunsOut(briefing(FIRST, second(over)))
      expect(rang).toEqual({ all: [says('Docs')], asked: [] })
    })
  })

  describe('and neither phone has it, but a banner here did', () => {
    beforeEach(() => {
      refuses = { all: 'rate_limited', asked: 'rate_limited' }
      const { send } = night
      night.send = (notices, by, took) => (by === 'desktop' ? 'sent' : send(notices, by, took))
    })

    it.each([
      ['as the app runs on', untilItRunsOut],
      ['over a restart', restartsUntilItRunsOut]
    ])('tells the phones only what has not run out, %s', async (_, until) => {
      await until({ ...approval, to: BOTH })
      expect(rang).toEqual({ all: [], asked: [] })
    })

    it.each([
      ['as the app runs on', untilItRunsOut],
      ['over a restart', restartsUntilItRunsOut]
    ])('tells the phones what is left of several, %s', async (_, until) => {
      await until({ ...approval, to: BOTH }, { ...other, to: BOTH })
      const left = ['plugin | Which name?']
      expect(rang).toEqual({ all: left, asked: left })
    })
  })

  it.each([
    ['as the app runs on', untilItRunsOut],
    ['over a restart', restartsUntilItRunsOut]
  ])(
    'tells the first what only it rings for, though the other has the rest, %s',
    async (_, until) => {
      refuses = { all: 'rate_limited' }
      const target = { notificationId: 'turn', phoneKind: DONE }
      const turn = question('turn', { to: PHONE, title: 'Ready', deadlineAt: RUNS_OUT, target })
      await until(approval, turn)
      expect(rang).toEqual({
        all: ['agent-task-complete | finished | Ready'],
        asked: ['plugin | Kim asks for access']
      })
    }
  )

  it('tells neither phone of what ran out since one of them had it, over a restart', async () => {
    await restartsUntilItRunsOut(approval)
    expect(rang).toEqual({ all: ['plugin | Kim asks for access'], asked: [] })
  })

  it('shows no banner here of what ran out once a phone had it', async () => {
    refuses = {}
    quietly()
    const { send } = night
    let banners = 0
    night.send = (notices, by, took) => {
      if (by === 'phone') {
        return send(notices, by, took)
      }
      banners += 1
      return 'failed'
    }
    expect(await host.admits({ ...approval, to: BOTH })).toBe(false)
    goTo(QUIET_ENDS)
    await host.tick()
    goTo(RUNS_OUT - MINUTE)
    await host.tick()
    expect(banners).toBe(2)
    goTo(RUNS_OUT)
    await host.tick()
    expect(banners).toBe(2)
    expect(night.store.state().wakes).toMatchObject([{ due: { desktop: false, phone: false } }])
  })

  it.each([
    ['as the app runs on', untilItRunsOut],
    ['over a restart', restartsUntilItRunsOut]
  ])('still tells both of one that ran out before either had it, %s', async (_, until) => {
    refuses = { all: 'rate_limited', asked: 'rate_limited' }
    await until(approval)
    const once = ['plugin | Kim asks for access']
    expect(rang).toEqual({ all: once, asked: once })
  })
})

describe('a notice that comes anew, on a start that can’t read the disk', () => {
  const QUIET_ENDS = NOON + 2 * HOUR
  const notice = (body: string) =>
    controller.dispatchOwnerNotice(
      { id: 'release', title: 'Docs asked you', body, desktop: false },
      getDefaultNotificationSettings()
    )
  let host: AttentionHost

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    goTo(NOON)
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: QUIET_ENDS }
    controller.useAttention(night.start())
    expect(await notice('Which one?')).toBe('held')
    goTo(NOON + HOUR)
    host = night.restart()
    controller.useAttention(host)
    night.broken.add('state')
  })

  /** The disk can be read again, and quiet ends. */
  async function quietEnds(): Promise<void> {
    night.broken.clear()
    await host.tick()
    reachable = true
    refuses = {}
    goTo(QUIET_ENDS)
    await host.tick()
    goTo(QUIET_ENDS + MINUTE)
    await host.tick()
  }
  const CARD = 'plugin | Docs asked you'

  it('leaves the one that waited to be told when no phone could be reached', async () => {
    reachable = false
    const { waiting } = night.store.state()
    expect(await notice('Which one now?')).toBe('failed')
    expect(night.store.state().waiting).toEqual(waiting)
    await quietEnds()
    expect(rang).toEqual({ all: [CARD], asked: [CARD] })
  })

  it('leaves it for all of them when one of them did not take this', async () => {
    refuses = { asked: 'rate_limited' }
    expect(await notice('Which one now?')).toBe('failed')
    await quietEnds()
    expect(rang).toEqual({ all: ['plugin | Which one now?', CARD], asked: [CARD] })
  })

  it('tells them of it no more once each of them took this', async () => {
    expect(await notice('Which one now?')).toBe('sent')
    await quietEnds()
    const once = ['plugin | Which one now?']
    expect(rang).toEqual({ all: once, asked: once })
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })
})

it.each([
  [
    'an agent’s turn here',
    alertOfPhoneEvent({ type: 'notification', title: 'Ready', body: '', ...DONE })
  ],
  ['a turn a window tells of', alertOfWindowRequest(DONE, 'Ready', { desktop: true, phone: true })],
  ['a notice', alertOfNotice({ id: 'news', title: 'Ready', body: '', phoneKind: DONE })]
])('takes %s for what it was when it goes out by itself after it waited', (_, alert) => {
  const held = {
    ...alert,
    version: 1,
    reason: 'asleep',
    heldAt: NIGHT,
    releaseAt: MORNING
  } as const
  expect(phoneEventOf(noticeOfHeld(held), MORNING)).toMatchObject(DONE)
})
