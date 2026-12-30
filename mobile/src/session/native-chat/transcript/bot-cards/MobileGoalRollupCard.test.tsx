// @vitest-environment happy-dom
import { act } from 'react'
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GoalPlanStanding } from '../../../../../../src/shared/bots/bot-goal-plans'
import type {
  GoalPlanCard,
  GoalRollupCard
} from '../../../../../../src/shared/bots/bot-goal-rollup-cards'
import { botFailure } from '../../../../../../src/shared/bots/bot-failure-copy'
import { RpcRefusedError } from '../../../../transport/rpc/rpc-refused-error'
import type { ConnectionState } from '../../../../transport/connection/connection-state'
import {
  createFakeRpcClient,
  rpcSuccess
} from '../../../../mobile-web-shell/test-support/bridge-host-test-fakes'
import { MobileNativeChatNoticePill } from '../notices/MobileNativeChatNoticePill'
import { MobileBotCardHostContext } from './mobile-bot-card-host'
import { MobileGoalPlanCard } from './MobileGoalPlanCard'
import { MobileGoalRollupCard } from './MobileGoalRollupCard'

const BOTS = [
  { id: 'maple', name: 'Maple', avatar: null },
  { id: 'docs', name: 'Docs', avatar: null },
  { id: 'api', name: 'API', avatar: null }
]

vi.mock('react-native', () => vi.importActual('react-native-web'))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null }
}))
vi.mock('../../../../bots/MobileBotAvatar', () => ({ MobileBotAvatar: () => null }))
vi.mock('../../../../bots/host-bot-store', async (original) => ({
  ...(await original<typeof import('../../../../bots/host-bot-store')>()),
  useHostBotsEntry: () => ({ bots: BOTS })
}))

const ref = (botId: string, botName: string, id: string, title: string) => ({
  botId,
  botName,
  id,
  title
})
const guide = ref('docs', 'Docs', 'guide', 'Update the setup guide')
const links = ref('api', 'API', 'links', 'Repair the guide’s links')
const slow = ref('api', 'API', 'slow', 'Look into the slow query')
const typo = ref('docs', 'Docs', 'typo', 'Correct a typo')
const card: GoalRollupCard = {
  botId: 'maple',
  rollupId: 'ru-1',
  briefing: 'morning',
  summary: 'The guide came from two bots, shown once.',
  rows: [{ ...guide, also: [links] }],
  more: [slow],
  filtered: [{ ...typo, reason: 'routine' }],
  waiting: 0,
  handled: [],
  handledCount: 0
}

const LATER = Date.UTC(2100, 0, 1)
const plan: GoalPlanCard = {
  botId: 'maple',
  planId: 'pl-1',
  actions: [
    { ...guide, also: [links], action: 'accept' },
    { ...typo, action: 'not_now' },
    { ...slow, action: 'snooze' }
  ],
  snoozeUntil: LATER
}

type Standing = {
  state: string
  start?: string
  snoozedUntil?: number
  rollupId?: string | null
  mergedInto?: string | null
  assigneeBotId?: string
  coveredBy?: { itemUid: string; botId: string }
}
let standing: Record<string, Standing>
let planStanding: GoalPlanStanding | null
let lineStandings: Record<string, string>
/** The bots, and the plan, that can't be read just now. */
let unreadable: string[]
/** The ones their host no longer keeps, and the ones its answer leaves out without saying so. */
let gone: string[]
let leftOut: string[]
let connection: ConnectionState
/** When it last connected, which tells one connection from the next. Null at first, so a drop is named
 *  at once. */
let connectedAt: number | null
let answers: { method: string; params: unknown }[]
let refusal: Error | null
let mounted: ReactTestRenderer[]

beforeEach(() => {
  standing = {}
  planStanding = 'waiting'
  lineStandings = {}
  unreadable = []
  gone = []
  leftOut = []
  connection = 'connected'
  connectedAt = null
  answers = []
  refusal = null
  mounted = []
})
afterEach(() => act(() => mounted.forEach((tree) => tree.unmount())))

const proposal = ({ id, title }: { id: string; title: string }) => ({
  id,
  title,
  why: 'Two pages are out of date. https://github.com/acme/api/issues/12',
  ask: id === 'guide' ? 'Replace both screenshots and name the new button.' : title,
  handledAlone: false,
  blastRadius: { where: { kind: 'local' }, onAccept: 'bot_works_on_it' },
  rollupId: 'ru-1',
  mergedInto: id === 'links' ? 'guide' : null,
  snoozedUntil: null,
  ...(standing[id] ?? { state: 'presented' })
})

const planNow = () =>
  planStanding && {
    planId: 'pl-1',
    botId: 'maple',
    standing: planStanding,
    expiresAt: LATER,
    snoozeUntil: LATER,
    lines: plan.actions.map(({ id, botId, title, action }) => ({
      id,
      botId,
      action,
      standing: lineStandings[id] ?? (planStanding === 'confirmed' ? 'applied' : 'waiting'),
      proposal: proposal({ id, title }),
      also: []
    }))
  }

/** Answers what the card asked since the last call, as its host would. */
async function settle(
  client: ReturnType<typeof createFakeRpcClient>,
  from: number
): Promise<number> {
  const asked = client.requests.slice(from)
  await act(async () => {
    for (const request of asked) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the cards send only object params that name the bot.
      const params = request.args[1] as { botId: string; ids?: string[] }
      const reads = request.method === 'bots.proposals.plan' ? 'plan' : params.ids && params.botId
      if (reads && unreadable.includes(reads)) {
        request.reject(new Error('No answer'))
      } else if (request.method === 'bots.proposals.plan') {
        request.resolve(rpcSuccess(request.method, { plan: planNow() }))
      } else if (request.method === 'bots.proposals.list') {
        const mine = [guide, links, slow, typo].filter(
          ({ id }) => params.ids?.includes(id) && ![...gone, ...leftOut].includes(id)
        )
        const missing = gone.filter((id) => params.ids?.includes(id))
        request.resolve(rpcSuccess(request.method, { proposals: mine.map(proposal), missing }))
      } else if (refusal) {
        request.reject(refusal)
      } else {
        answers.push({ method: request.method, params })
        request.resolve(
          rpcSuccess(
            request.method,
            request.method === 'bots.proposals.confirmPlan'
              ? { outcome: planStanding, plan: planNow() }
              : { snoozed: true }
          )
        )
      }
    }
  })
  return from + asked.length
}

const hostOf = (client: ReturnType<typeof createFakeRpcClient>) => ({
  client,
  hostKey: 'host',
  pairedHostId: 'paired',
  hostLabel: 'Studio',
  openBotChat: vi.fn(),
  openBotHome: vi.fn(),
  editOffer: vi.fn()
})

async function show(drawn: React.JSX.Element) {
  const client = createFakeRpcClient({
    getState: () => connection,
    getLastConnectedAt: () => connectedAt
  })
  const host = hostOf(client)
  act(() => {
    mounted.push(
      create(
        <MobileBotCardHostContext.Provider value={host}>{drawn}</MobileBotCardHostContext.Provider>
      )
    )
  })
  act(() => client.streams[0]!.emit({ type: 'ready' }))
  let seen = await settle(client, 0)
  return {
    client,
    openBotHome: host.openBotHome,
    connects: (state: ConnectionState) => {
      connectedAt = state === 'connected' ? (connectedAt ?? 0) + 1 : connectedAt
      connection = state
      act(() => client.pushState(state))
    },
    /** Its event stream is back on the new connection, which has every card read again. */
    streams: () => act(() => client.streams.at(-1)!.emit({ type: 'ready' })),
    settle: async () => {
      seen = await settle(client, seen)
    }
  }
}

const root = (): ReactTestInstance => mounted.at(-1)!.root
const words = (): string => JSON.stringify(mounted.at(-1)!.toJSON())
const pills = (): string[] =>
  root()
    .findAllByType(MobileNativeChatNoticePill)
    .map(({ props }) => props.label)
const press = (label: string): void =>
  act(() => {
    root()
      .findAllByType(MobileNativeChatNoticePill)
      .find(({ props }) => props.label === label)!
      .props.onPress()
  })
const enabled = (label: string): boolean =>
  !root()
    .findAllByType(MobileNativeChatNoticePill)
    .find(({ props }) => props.label === label)!.props.disabled
const goalsChange = (client: ReturnType<typeof createFakeRpcClient>, botIds: string[]): void =>
  act(() => client.streams[0]!.emit({ type: 'botsChanged', kinds: ['lookAround'], botIds }))
const unfold = (label: string): void =>
  act(() => {
    root()
      .findAll(
        ({ props }) =>
          props.accessibilityState?.expanded === false && typeof props.onPress === 'function'
      )
      .find((fold) => fold.findAll(({ children }) => children.includes(label)).length > 0)!
      .props.onPress()
  })

it('lists a briefing with its answers, and folds the rest', async () => {
  await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  expect(words()).toContain('Morning briefing')
  expect(words()).toContain('4 from 2 bots')
  expect(words()).toContain('Docs')
  expect(words()).toContain('Will do: Replace both screenshots and name the new button.')
  expect(words()).toContain('Answered together: Repair the guide’s links · API')
  expect(words()).toContain('This computer only · Docs starts on it')
  expect(pills()).toEqual(['Go ahead', 'Not now', 'Snooze'])
  unfold('1 more')
  unfold('1 filtered')
  expect(words()).toContain('Look into the slow query')
  expect(words()).toContain('Routine')
  expect(pills()).toHaveLength(9)
})

it('answers the bot that made it, then opens that bot once it started', async () => {
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  press('Go ahead')
  await shown.settle()
  expect(answers).toEqual([
    {
      method: 'bots.proposals.respond',
      params: {
        botId: 'docs',
        proposalId: 'guide',
        response: 'accept',
        // The host takes it only while this briefing has the proposal.
        rollupId: 'ru-1',
        covers: ['links']
      }
    }
  ])
  standing = { guide: { state: 'accepted', start: 'starting' }, links: { state: 'withdrawn' } }
  await shown.settle()
  expect(words()).toContain('Starting…')
  expect(words()).not.toContain('Started')
  expect(pills()).toEqual([])
  standing = { guide: { state: 'accepted', start: 'failed' }, links: { state: 'withdrawn' } }
  goalsChange(shown.client, ['docs'])
  await shown.settle()
  expect(words()).toContain('Could not start yet, trying again')
  expect(pills()).toEqual([])
  standing = { guide: { state: 'accepted' }, links: { state: 'withdrawn' } }
  goalsChange(shown.client, ['docs'])
  await shown.settle()
  expect(words()).toContain('Started')
  expect(pills()).toEqual(['Open Docs'])
  press('Open Docs')
  expect(shown.openBotHome).toHaveBeenCalledWith(BOTS[1])
})

it('names the bot that starts on it where that is another than the one that proposed it', async () => {
  const handed = { ...slow, assignee: { botId: 'docs', botName: 'Docs' } }
  standing = { slow: { state: 'presented', assigneeBotId: 'docs' } }
  const shown = await show(
    <MobileGoalRollupCard card={{ ...card, rows: [handed], more: [] }} fontScale={1} />
  )
  expect(words()).toContain('This computer only · Docs starts on it')
  press('Go ahead')
  await shown.settle()
  expect(answers).toMatchObject([{ params: { botId: 'api', proposalId: 'slow' } }])
  standing = { slow: { state: 'accepted', assigneeBotId: 'docs' } }
  goalsChange(shown.client, ['api'])
  await shown.settle()
  expect(pills()).toEqual(['Open Docs'])
  press('Open Docs')
  expect(shown.openBotHome).toHaveBeenCalledWith(BOTS[1])
})

it('leads to the bot that already has it open', async () => {
  standing = {
    slow: { state: 'withdrawn', coveredBy: { itemUid: 'item-elsewhere', botId: 'docs' } }
  }
  const shown = await show(
    <MobileGoalRollupCard card={{ ...card, rows: [slow], more: [] }} fontScale={1} />
  )
  expect(words()).toContain('Already open')
  expect(words()).not.toContain('starts on it')
  expect(pills()).toEqual(['Open Docs'])
  press('Open Docs')
  expect(shown.openBotHome).toHaveBeenCalledWith(BOTS[1])
})

it('says that the bot is paused in the phone’s own words', async () => {
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  refusal = new RpcRefusedError('invalid_argument', 'paused', {
    botFailure: botFailure('proposalBotPaused', { bot: 'Docs' })
  })
  press('Go ahead')
  await shown.settle()
  expect(words()).toContain('Docs is paused, so it can’t start on this. Resume it first.')
  expect(pills()).toEqual(['Go ahead', 'Not now', 'Snooze'])
})

it('snoozes in the briefing, and reads again when the bot’s goals change', async () => {
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  press('Snooze')
  await shown.settle()
  expect(answers).toEqual([
    {
      method: 'bots.proposals.snooze',
      params: {
        botId: 'docs',
        proposalId: 'guide',
        until: expect.any(Number),
        rollupId: 'ru-1',
        covers: ['links']
      }
    }
  ])
  standing = { guide: { state: 'declined' }, links: { state: 'declined' } }
  act(() =>
    shown.client.streams[0]!.emit({ type: 'botsChanged', kinds: ['items'], botIds: ['docs'] })
  )
  goalsChange(shown.client, ['docs', 'api'])
  await shown.settle()
  expect(words()).toContain('Passed')
  expect(pills()).toEqual([])
})

it('says what the host said when it refuses, and keeps the answers', async () => {
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  refusal = new Error('That proposal was already answered.')
  press('Not now')
  await shown.settle()
  expect(words()).toContain('That proposal was already answered.')
  expect(pills()).toEqual(['Go ahead', 'Not now', 'Snooze'])
})

it('sends one answer for two taps in a row', async () => {
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  const goAhead = root()
    .findAllByType(MobileNativeChatNoticePill)
    .find(({ props }) => props.label === 'Go ahead')!
  const { onPress } = goAhead.props
  act(() => {
    onPress()
    onPress()
  })
  await shown.settle()
  expect(answers).toHaveLength(1)
})

it('answers nothing while either bot of a row could not be read, and does once it can', async () => {
  unreadable = ['api']
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  expect(words()).toContain('Could not check how these stand now.')
  expect(words()).toContain('Answered together: Repair the guide’s links · API')
  expect(enabled('Go ahead')).toBe(false)
  press('Go ahead')
  await shown.settle()
  expect(answers).toEqual([])
  unreadable = []
  press('Try again')
  await shown.settle()
  expect(words()).not.toContain('Could not check')
  expect(enabled('Go ahead')).toBe(true)
})

it('answers nothing while the computer is out of reach', async () => {
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  shown.connects('disconnected')
  expect(words()).toContain('Studio is offline')
  expect(enabled('Not now')).toBe(false)
  press('Not now')
  await shown.settle()
  expect(answers).toEqual([])
  shown.connects('connected')
  // It may have changed meanwhile, so what was read before is not answered on.
  expect(enabled('Not now')).toBe(false)
  press('Not now')
  shown.streams()
  expect(enabled('Not now')).toBe(false)
  await shown.settle()
  expect(answers).toEqual([])
  expect(enabled('Not now')).toBe(true)
})

it('says that one is gone, and answers for what is left of a shared one', async () => {
  gone = ['guide', 'slow']
  await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  expect(words()).toContain('Repair the guide’s links')
  expect(words()).not.toContain('Answered together')
  expect(enabled('Go ahead')).toBe(true)
  unfold('1 more')
  expect(words()).toContain('No longer applies')
  expect(pills()).toEqual(['Go ahead', 'Not now', 'Snooze'])
})

it('holds a shared one back while an answer left one of it out, and says so', async () => {
  leftOut = ['links']
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  expect(words()).toContain('Could not check how these stand now.')
  expect(words()).toContain('Answered together: Repair the guide’s links · API')
  expect(enabled('Go ahead')).toBe(false)
  press('Go ahead')
  await shown.settle()
  expect(answers).toEqual([])
})

it('answers none that went back to its bot’s own chat, nor names it as answered together', async () => {
  const back = { state: 'presented', rollupId: null, mergedInto: null }
  standing = { links: back, slow: back }
  const shown = await show(<MobileGoalRollupCard card={card} fontScale={1} />)
  expect(words()).toContain('Repair the guide’s links · API · Waiting in API’s chat')
  expect(words()).not.toContain('Answered together')
  unfold('1 more')
  expect(pills()).toEqual(['Go ahead', 'Not now', 'Snooze'])
  press('Go ahead')
  await shown.settle()
  expect(answers).toEqual([
    {
      method: 'bots.proposals.respond',
      params: { botId: 'docs', proposalId: 'guide', response: 'accept', rollupId: 'ru-1' }
    }
  ])
})

it('confirms a plan in one call, and says what each line came to', async () => {
  const shown = await show(<MobileGoalPlanCard card={plan} fontScale={1} />)
  expect(words()).toContain('Nothing changes until you confirm.')
  expect(words()).toContain('This computer only · Docs starts on it')
  expect(words()).toContain('Will do: Replace both screenshots and name the new button.')
  expect(words()).toContain('Answered together: Repair the guide’s links · API')
  expect(answers).toEqual([])
  standing = {
    guide: { state: 'accepted', start: 'starting' },
    typo: { state: 'declined' },
    slow: { state: 'presented', snoozedUntil: LATER }
  }
  const confirm = root()
    .findAllByType(MobileNativeChatNoticePill)
    .find(({ props }) => props.label === 'Confirm')!.props.onPress
  act(() => {
    confirm()
    confirm()
  })
  planStanding = 'confirmed'
  await shown.settle()
  expect(answers).toEqual([
    { method: 'bots.proposals.confirmPlan', params: { botId: 'maple', planId: 'pl-1' } }
  ])
  expect(words()).toContain('Your answers')
  expect(words()).toContain('Starting…')
  expect(words()).toContain('Passed')
  expect(words()).toContain('Snoozed')
  expect(pills()).toEqual([])
})

it('never says of a line that did not start that it did, and says why', async () => {
  const shown = await show(<MobileGoalPlanCard card={plan} fontScale={1} />)
  refusal = new RpcRefusedError('invalid_argument', 'paused', {
    botFailure: botFailure('proposalBotPaused', { bot: 'Docs' })
  })
  press('Confirm')
  planStanding = 'confirmed'
  lineStandings = { guide: 'unstarted' }
  standing = { typo: { state: 'declined' }, slow: { state: 'snoozed', snoozedUntil: LATER } }
  await shown.settle()
  await shown.settle()
  expect(words()).toContain('Your answers')
  expect(words()).toContain('Did not start')
  expect(words()).not.toContain('Started')
  expect(words()).toContain('Docs is paused, so it can’t start on this. Resume it first.')
  expect(pills()).toEqual([])
  // Said yes to again somewhere else, it is what that came to.
  standing = { ...standing, guide: { state: 'accepted' } }
  goalsChange(shown.client, ['docs'])
  await shown.settle()
  expect(words()).toContain('Started')
  expect(words()).not.toContain('Did not start')
})

it('says which line of a plan changed, and answers none of it', async () => {
  const shown = await show(<MobileGoalPlanCard card={plan} fontScale={1} />)
  planStanding = 'changed'
  lineStandings = { typo: 'settled', slow: 'archived', guide: 'paused' }
  standing = { typo: { state: 'declined' } }
  press('Confirm')
  await shown.settle()
  expect(words()).toContain('Not confirmed')
  expect(words()).toContain(
    'Some of these changed, so nothing was answered. Ask Maple for a new plan.'
  )
  expect(words()).toContain('Its goal ended')
  expect(words()).toContain('Its goal is paused')
  expect(words()).toContain('Passed')
  expect(pills()).toEqual([])
})

it.each([
  ['expired', 'This plan ran out, so nothing was answered. Ask Maple for a new one.'],
  [null, 'This plan is no longer kept. Ask Maple for a new one.']
] as const)('has no Confirm for a plan that is %s', async (now, says) => {
  planStanding = now
  await show(<MobileGoalPlanCard card={plan} fontScale={1} />)
  expect(words()).toContain(says)
  expect(pills()).toEqual([])
})

it('confirms no plan it could not read, or while the computer is out of reach', async () => {
  const shown = await show(<MobileGoalPlanCard card={plan} fontScale={1} />)
  unreadable = ['plan']
  goalsChange(shown.client, ['api'])
  await shown.settle()
  expect(words()).toContain('Could not check how these stand now.')
  expect(enabled('Confirm')).toBe(false)
  press('Confirm')
  await shown.settle()
  expect(answers).toEqual([])
  unreadable = []
  press('Try again')
  await shown.settle()
  expect(enabled('Confirm')).toBe(true)
  shown.connects('reconnecting')
  expect(enabled('Confirm')).toBe(false)
  press('Confirm')
  shown.connects('connected')
  expect(enabled('Confirm')).toBe(false)
  press('Confirm')
  shown.streams()
  expect(enabled('Confirm')).toBe(false)
  await shown.settle()
  expect(answers).toEqual([])
  expect(enabled('Confirm')).toBe(true)
})

it('asks how a plan stands when its Confirm got no answer', async () => {
  const shown = await show(<MobileGoalPlanCard card={plan} fontScale={1} />)
  refusal = new Error('The connection was lost.')
  press('Confirm')
  await shown.settle()
  await shown.settle()
  expect(words()).toContain('The connection was lost.')
  expect(enabled('Confirm')).toBe(true)
  press('Confirm')
  // It went through; only its answer was lost.
  planStanding = 'confirmed'
  standing = { guide: { state: 'accepted' }, typo: { state: 'declined' } }
  await shown.settle()
  await shown.settle()
  expect(words()).toContain('Your answers')
  expect(words()).not.toContain('The connection was lost.')
})
