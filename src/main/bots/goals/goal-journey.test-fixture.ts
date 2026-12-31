// One host with its bots, for whole goal journeys: the real engine, RPC methods, item and goal files,
// memory and phone gateway, on a clock the test moves.

// First: it stands in for the host's edges before anything here loads them.
import {
  journeyEdges,
  resetJourneyEdges,
  type JourneyReply,
  type JourneyRun
} from './goal-journey-host.test-fixture'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import type { Goal, GoalPatch, GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { GoalProposalView, GoalView } from '../../../shared/bots/bot-goal-views'
import { isInternalBotSessionId } from '../../../shared/bots/bot-internal-session'
import { hostBadgeCount } from '../../../shared/unread/unread-contract'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { readGatewayBotItems } from '../../runtime/gateway/gateway-bot-item-source'
import { GatewayShadowStore } from '../../runtime/gateway/gateway-shadow-store'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcContext } from '../../runtime/rpc/core'
import { BOT_GOAL_METHODS } from '../../runtime/rpc/methods/bots-goals'
import { BOT_LOOK_AROUND_METHODS } from '../../runtime/rpc/methods/bots-look-around'
import { COS_METHODS } from '../../runtime/rpc/methods/chief-of-staff'
import { BOT_ITEMS_METHODS } from '../../runtime/rpc/methods/bots-items'
import { BotItemsStore } from '../bot-items-store'
import type { BotItemMail } from '../bot-items-schema'
import { BotLookAroundStore } from '../bot-look-around-store'
import { UnsettledBotSessions } from '../bot-unsettled-sessions'
import { BotMemoryLedgerStore } from '../memory/ledger-store'
import { runBotDream } from '../memory/dream-runtime'
import { JourneyCheckout } from './goal-journey-checkout.test-fixture'
import { openJourneyItems } from './goal-journey-items.test-fixture'
import { trackWork } from './goal-journey-work.test-fixture'
import { GoalStore } from './goal-store'
import { remoteOf } from './goal-store.test-fixture'
import { runtimeGoals } from './goals-runtime'

const appRoot = vi.hoisted(() => ({ path: '' }))
vi.mock('../../persistence/loading-store/user-data-path', async (original) => ({
  ...(await original<object>()),
  getCanonicalUserDataPath: () => appRoot.path
}))

const MINUTE = 60_000
const WAIT_LIMIT_MS = 10_000
const METHODS = [
  ...BOT_GOAL_METHODS,
  ...BOT_LOOK_AROUND_METHODS,
  ...COS_METHODS,
  ...BOT_ITEMS_METHODS
]
/** `day` days after Wednesday, 10 June 2026, at this time on the host's clock. */
export const on = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 5, 10 + day, hour, minute).getTime()

export function openJourney(bots: Bot[] = [makeTestBot({ agent: 'claude' })]) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(on(0, 10))
  resetJourneyEdges()
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'goal-journey-')))
  appRoot.path = root
  setAppEnvironment({
    // The bots' home folders and memory follow it, so none is the owner's own.
    getPath: (name) => (name === 'userData' ? root : join(root, name)),
    getAppPath: () => root,
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  const paths = { items: join(root, 'items.sqlite'), goals: join(root, 'goals.sqlite') }
  const items = BotItemsStore.open(paths.items)
  const goals = GoalStore.open(paths.goals)
  const shadow = new GatewayShadowStore(':memory:', undefined, true)
  const notices: { id: string; body: string }[] = []
  const lookAround = new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {})
  const checkout = new JourneyCheckout(root)
  const mailed = openJourneyItems(items, bots, () => runtime)
  // One change of a bot at a time, as its controller has it.
  let queue: Promise<unknown> = Promise.resolve()
  const holding = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work)
    queue = run.catch(() => undefined)
    return run
  }
  bots.forEach((bot) => mkdirSync(join(root, 'bots', bot.folder), { recursive: true }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: goals reach only these parts of the runtime.
  const runtime: KnotportRuntimeService = {
    goals: remoteOf(goals),
    bots: {
      assertEnabled: () => {},
      enabled: () => true,
      // As they are saved now: what was read before a change does not change with it.
      list: () => bots.map((bot) => ({ ...bot })),
      update: async () => bots[0],
      serialize: holding,
      memory: new BotMemoryLedgerStore()
    },
    lookAround,
    unsettledBotSessions: new UnsettledBotSessions(),
    botItems: Object.assign(mailed.host, { numbers: { saw: () => {} } }),
    getOrchestrationDb: () => mailed.orchestration,
    notifyMessageArrived: mailed.arrived,
    getConnectorCloud: () => ({}),
    requireStore: () => ({ getSettings: () => ({ notifications: {} }) }),
    isWorkspaceNotificationMuted: () => false,
    dispatchOwnerNotice: (notice: { id: string; body: string }) => notices.push(notice),
    dismissMobileNotification: () => {},
    notifyBotsChanged: () => {},
    listRepos: () => checkout.repos(),
    listFolderWorkspaces: () => [],
    getWorktreePs: async () => ({ worktrees: [] }),
    createManagedWorktree: checkout.add,
    removeManagedWorktree: checkout.remove,
    createHostedReview: checkout.openReview
  } as unknown as KnotportRuntimeService
  const engine = runtimeGoals(runtime)
  const working = trackWork(engine)

  const call = async <T>(
    name: string,
    input: Record<string, unknown>,
    caller: RpcCallerIdentity = { kind: 'desktop' },
    over: Partial<RpcContext> = {}
  ): Promise<T> => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each method parses its own params below.
    const method = METHODS.find((entry) => entry.name === name) as unknown as {
      params: { parse: (value: unknown) => unknown }
      handler: (params: unknown, context: RpcContext) => Promise<T>
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these context parts.
    const context = { runtime, caller, ...over } as unknown as RpcContext
    return method.handler(method.params.parse(input), context)
  }

  /** Lets what was started without being waited for finish. */
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 20; round += 1) {
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  /** Waits for what goes on by itself, as long as it takes: bots' files are read from disk, which no
   *  number of turns is sure to cover. Past the limit the test's own assertion says what is missing. */
  const waitUntil = async (so: () => boolean): Promise<void> => {
    const from = performance.now()
    while (!so() && performance.now() - from < WAIT_LIMIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
  }
  /** Fails a step that waits for what the test does only after it, rather than wait with it. */
  const inTime = async (step: Promise<void>): Promise<void> => {
    let over = false
    const ends = (): void => void (over = true)
    step.then(ends, ends)
    await waitUntil(() => over)
    if (!over) {
      throw new Error('The step still waits for something')
    }
    await step
  }
  const minutes = new Set<Promise<void>>()
  const running = (): boolean =>
    bots.some(({ id }) => {
      const { runs, goalRuns } = lookAround.get(id)
      return [...runs, ...(goalRuns?.runs ?? [])].some(({ endedAt }) => endedAt === undefined)
    })
  /** Waits for every minute and run begun here to end. A test that held one up lets it go first, and
   *  waits for this however it ends: they use the stores it closes, and a run keeps a timer. Fails
   *  when one is still going past the limit. */
  const quiet = async (): Promise<void> => {
    const over = (): boolean => minutes.size === 0 && !running()
    await waitUntil(over)
    if (!over()) {
      throw new Error('A minute or run begun here is still going')
    }
    await settle()
  }
  const wholeMinute = async (): Promise<void> => {
    await engine.tick()
    await working.finished()
    await settle()
    // The host's gateway follows its items as they change.
    if (world.needsYou() !== seenNeedsYou) {
      seenNeedsYou = world.needsYou()
      await world.phone()
    }
  }
  /** The scheduler's minute, and everything it began. */
  const minute = (): Promise<void> => {
    const run = wholeMinute()
    minutes.add(run)
    // Also when it fails before the test comes to wait for it.
    const ends = (): void => void minutes.delete(run)
    run.then(ends, ends)
    return run
  }

  const botId = bots[0]!.id
  let seenNeedsYou = 0
  const alerted = new Set<number>()
  const world = {
    runtime,
    engine,
    goals,
    items,
    paths,
    root,
    checkout,
    notices,
    call,
    settle,
    waitUntil,
    inTime,
    quiet,
    minute,
    botId,
    runs: (): JourneyRun[] =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fake agent adds runs, in this shape.
      journeyEdges.runs as JourneyRun[],
    cards: () => journeyEdges.cards,
    answerWith: (reply: (run: JourneyRun) => JourneyReply | Promise<JourneyReply>): void => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake agent calls it with the run it was given.
      journeyEdges.reply = reply as (run: unknown) => unknown
    },
    /** Moves the clock and runs the minute there. */
    at: (time: number): Promise<void> => {
      vi.setSystemTime(time)
      return minute()
    },
    /** Every fifth minute from now to `time`, as the scheduler would. */
    until: async (time: number, every = 5): Promise<void> => {
      while (Date.now() + every * MINUTE <= time) {
        vi.setSystemTime(Date.now() + every * MINUTE)
        await minute()
      }
    },
    /** The bot asks for a goal in its owner's chat and the owner confirms it. */
    goal: async (
      goal: Record<string, unknown>,
      edits: GoalPatch = {},
      owner = botId
    ): Promise<GoalView> => {
      const { suggestion } = await call<{ suggestion: { id: string } }>(
        'bots.goals.propose',
        { callerSessionId: `home-${owner}`, goal },
        { kind: 'local-cli' }
      )
      const params = { botId: owner, suggestionId: suggestion.id, edits }
      return (await call<{ goal: GoalView }>('bots.goals.confirm', params)).goal
    },
    findings: (goal: Pick<Goal, 'id' | 'botId'>, raw = false) =>
      goals.listFindings(goal.botId, { goalId: goal.id, raw }),
    presented: async (owner = botId): Promise<GoalProposalView[]> =>
      (await call<{ proposals: GoalProposalView[] }>('bots.proposals.list', { botId: owner }))
        .proposals,
    /** `covers`: other bots' proposals of the same thing its card showed beside it. */
    respond: async (
      id: string,
      response: GoalProposalResponse,
      owner = botId,
      covers: string[] = []
    ): Promise<void> => {
      await call('bots.proposals.respond', { botId: owner, proposalId: id, response, covers })
      await settle()
    },
    /** A change of a bot, which waits for whatever holds them. */
    changeBot: (id: string, change: Partial<Bot>): Promise<void> =>
      holding(async () => {
        const at = bots.findIndex((bot) => bot.id === id)
        bots[at] = { ...bots[at]!, ...change }
      }),
    deleteBot: (id: string): Promise<void> =>
      holding(async () => {
        bots.splice(
          bots.findIndex((bot) => bot.id === id),
          1
        )
      }),
    /** What bots were woken with, oldest first. */
    mail: mailed.mail,
    /** Whether the item shows its bot on it, for a message of its owner's that it was woken with. */
    handled: mailed.handled,
    /** The mail of an item: what woke its bot, and what is owed it still. */
    mailOf: async (uid: string) => {
      const owed = (await mailed.remote.owedMail(0)).mails
      const about = (mails: readonly BotItemMail[]): number =>
        mails.filter(({ changes }) => changes.some(({ item }) => item.uid === uid)).length
      return { delivered: about(mailed.mail), owed: about(owed) }
    },
    needsYou: (owner = botId): number =>
      items.list({ botId: owner, statuses: ['needs_you'], actsForAccounts: null, limit: 200 }).items
        .length,
    /** Replies a goal's work would leave unread: a turn anywhere but in a run kept out of chats. */
    unreadReplies: (): number =>
      world
        .runs()
        .filter(
          ({ sessionId }) =>
            !isInternalBotSessionId(sessionId) || !lookAround.lookTurnIsQuiet(sessionId, 'success')
        ).length + world.cards().filter(({ body }) => body.kind !== 'status').length,
    badge: (): number =>
      hostBadgeCount({ botUnread: world.unreadReplies(), needsYou: world.needsYou() }),
    dream: (bot = bots[0]!) => runBotDream(runtime, bot, 'manual', false),
    /** What the owner's phone is told: the open decisions, and how many alerts it got so far. */
    phone: async () => {
      const facts = await readGatewayBotItems(paths.items, Date.now(), paths.goals)
      shadow.reconcile('botItems', facts, 'owner')
      shadow.alerts.pending(Date.now(), 'owner').forEach(({ sequence }) => alerted.add(sequence))
      const records = shadow.snapshot().records.filter(({ kind }) => kind === 'attention')
      return {
        records,
        decisions: records.flatMap((record) =>
          record.kind === 'attention' && record.attention.kind === 'decision'
            ? [record.attention]
            : []
        ),
        alerts: alerted.size
      }
    },
    close: (): void => {
      shadow.close()
      mailed.close()
      items.dispose()
      goals.dispose()
      rmSync(root, { recursive: true, force: true })
      vi.useRealTimers()
    }
  }
  return world
}

export type Journey = ReturnType<typeof openJourney>
