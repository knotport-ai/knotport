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
import { BOT_ITEM_OWNER_COMMENT_METHOD } from '../../runtime/rpc/methods/bots-items-owner-comment'
import { BotItemOwnerWatch } from '../bot-item-owed-mail'
import { BotItemsStore } from '../bot-items-store'
import type { BotItemRecord } from '../bot-items-schema'
import { BotLookAroundStore } from '../bot-look-around-store'
import { UnsettledBotSessions } from '../bot-unsettled-sessions'
import { BotMemoryLedgerStore } from '../memory/ledger-store'
import { runBotDream } from '../memory/dream-runtime'
import { JourneyCheckout } from './goal-journey-checkout.test-fixture'
import { GoalStore } from './goal-store'
import { remoteOf } from './goal-store.test-fixture'
import { runtimeGoals, type GoalEngine } from './goals-runtime'

const appRoot = vi.hoisted(() => ({ path: '' }))
vi.mock('../../persistence/loading-store/user-data-path', async (original) => ({
  ...(await original<object>()),
  getCanonicalUserDataPath: () => appRoot.path
}))

const MINUTE = 60_000
const METHODS = [
  ...BOT_GOAL_METHODS,
  ...BOT_LOOK_AROUND_METHODS,
  ...COS_METHODS,
  BOT_ITEM_OWNER_COMMENT_METHOD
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
  const ownerWatch = new BotItemOwnerWatch()
  const notices: { id: string; body: string }[] = []
  const lookAround = new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {})
  const checkout = new JourneyCheckout(root)
  bots.forEach((bot) => mkdirSync(join(root, 'bots', bot.folder), { recursive: true }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: goals reach only these parts of the runtime.
  const runtime = {
    goals: remoteOf(goals),
    bots: {
      assertEnabled: () => {},
      enabled: () => true,
      list: () => bots,
      update: async () => bots[0],
      memory: new BotMemoryLedgerStore()
    },
    lookAround,
    unsettledBotSessions: new UnsettledBotSessions(),
    botItems: {
      store: () => items,
      existingStore: async () => items,
      changed: (changed: readonly BotItemRecord[]) => ownerWatch.notify(changed),
      sendOwedMail: async () => {},
      chatRootOf: (id: string) => id,
      numbers: { saw: () => {} },
      ownerWatch,
      views: async (records: readonly BotItemRecord[]) => records
    },
    getOrchestrationDb: () => ({
      listBotConversationActsFor: () => new Map(),
      getBotConversationActsFor: () => undefined,
      getActiveDispatchForIdentity: () => undefined
    }),
    getConnectorCloud: () => ({}),
    requireStore: () => ({ getSettings: () => ({ notifications: {} }) }),
    isWorkspaceNotificationMuted: () => false,
    dispatchOwnerNotice: (notice: { id: string; body: string }) => notices.push(notice),
    dismissMobileNotification: () => {},
    notifyBotsChanged: () => {},
    listRepos: () => checkout.repos(),
    listFolderWorkspaces: () => [],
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
  /** The scheduler's minute, and everything it began. */
  const minute = async (): Promise<void> => {
    await engine.tick()
    await working.finished()
    await settle()
    // The host's gateway follows its items as they change.
    if (world.needsYou() !== seenNeedsYou) {
      seenNeedsYou = world.needsYou()
      await world.phone()
    }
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
    at: async (time: number): Promise<void> => {
      vi.setSystemTime(time)
      await minute()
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
      items.dispose()
      goals.dispose()
      rmSync(root, { recursive: true, force: true })
      vi.useRealTimers()
    }
  }
  return world
}

export type Journey = ReturnType<typeof openJourney>

/** Each bot's work, and the briefing after it, go on past the minute that began them; the tests wait. */
function trackWork(engine: GoalEngine): { finished: () => Promise<void> } {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the engine has this method; it is private because only its own minute calls it.
  const inner = engine as unknown as { work: (...minute: unknown[]) => Promise<void> }
  const { briefings } = engine
  const work = inner.work.bind(engine)
  const brief = briefings.brief.bind(briefings)
  const going = new Set<Promise<void>>()
  const tracked = (run: Promise<void>): Promise<void> => {
    going.add(run)
    return run
  }
  inner.work = (...minute) => tracked(work(...minute))
  briefings.brief = () => tracked(brief())
  return {
    finished: async () => {
      const runs = [...going]
      going.clear()
      await Promise.all(runs)
    }
  }
}
