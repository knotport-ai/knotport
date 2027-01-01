// A bot's goals as its host keeps them, and the smaller reads a goal card or a chat card makes.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { botRefKey, callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { Bot } from '../../../../../shared/bot-types'
import { BOT_GOAL_KINDS } from '../../../../../shared/bots/bot-change-scope'
import type { GoalFinding, GoalSuggestion } from '../../../../../shared/bots/bot-goals'
import type {
  BotGoalDetail,
  BotGoalsNamedRead,
  BotGoalsRead,
  BotGoalsSummary,
  GoalProposalView,
  NamedGoal
} from '../../../../../shared/bots/bot-goal-views'
import { createBotStoredRecord } from '../bot-stored-record'
import { createBotHostRead, useBotHostRead } from '../use-bot-host-read'

const KEPT_BOTS = 8
const NO_SUBSCRIPTION = (): (() => void) => () => {}

const goalsRead = createBotHostRead<BotGoalsRead>(
  'bots.goals.list',
  (result: BotGoalsRead) => result,
  'Failed to read goals:',
  BOT_GOAL_KINDS,
  0,
  KEPT_BOTS
)

export type BotGoalsState = {
  goals: BotGoalsRead | null
  /** The latest read failed: `goals` is the last one that landed, or null when none has. */
  failed: boolean
  retry: () => void
}

/** Null (no bot, or one whose host keeps no goals) reads nothing. */
export function useBotGoals(bot: Bot | null): BotGoalsState {
  const goals = useBotHostRead(goalsRead, bot)
  const hostId = bot?.hostId ?? null
  const id = bot?.id ?? null
  const ref = useMemo(() => (hostId && id ? { hostId, id } : null), [hostId, id])
  const failed = useSyncExternalStore(
    useCallback(
      (listener) => (ref ? goalsRead.subscribe(ref, listener) : NO_SUBSCRIPTION()),
      [ref]
    ),
    () => {
      const key = ref && botRefKey(ref)
      return key !== null && (goalsRead.state(key) === 'failed' || goalsRead.refreshFailed(key))
    }
  )
  const retry = useCallback(() => {
    if (ref) {
      goalsRead.request(ref)
    }
  }, [ref])
  return { goals, failed, retry }
}

export type BotPanelGoals = BotGoalsState & {
  /** How many proposals wait for the owner: the Goals tab and the line under it both say this number. */
  waiting: number
}

/** The goals a bot's panel shows, read once for its tabs and its Goals list, whichever tab is open.
 *  While the list has not landed, or its latest read failed, what waits is what the bot's activity says. */
export function useBotPanelGoals(
  bot: Bot | null,
  summary: BotGoalsSummary | undefined
): BotPanelGoals {
  const state = useBotGoals(bot)
  const listed = state.goals?.goals.reduce((sum, goal) => sum + goal.presentedProposals, 0)
  const waiting =
    (state.failed ? (summary?.proposals ?? listed) : (listed ?? summary?.proposals)) ?? 0
  return { ...state, waiting }
}

/** A read of one thing among a bot's goals, again on each change to them; null until it lands or
 *  while `method` is null. The value before a change stays until the next one is in. */
function useGoalRead<T>(
  bot: BotRef | null,
  method: string | null,
  params: string
): { value: T | null; failed: boolean; retry: () => void } {
  const hostId = bot?.hostId ?? null
  const id = bot?.id ?? null
  const asked = `${hostId}\n${id}\n${method}\n${params}`
  const [attempt, setAttempt] = useState(0)
  const [read, setRead] = useState<{ asked: string; value: T | null; failed: boolean } | null>(null)
  useEffect(() => {
    if (!method || !id || !hostId) {
      return
    }
    let latest = 0
    let live = true
    const load = (): void => {
      latest += 1
      const current = latest
      void callBotRpc<T>({ hostId }, method, { botId: id, ...JSON.parse(params) })
        .then((value) => {
          if (live && current === latest) {
            setRead({ asked, value, failed: false })
          }
        })
        .catch(() => {
          if (live && current === latest) {
            setRead((before) =>
              before?.asked === asked && before.value !== null
                ? before
                : { asked, value: null, failed: true }
            )
          }
        })
    }
    load()
    const stop = onBotsChanged(load, hostId, { botId: id, kinds: BOT_GOAL_KINDS })
    return () => {
      live = false
      stop()
    }
  }, [asked, attempt, hostId, id, method, params])
  const retry = useCallback(() => {
    setRead((before) => (before?.asked === asked && before.value !== null ? before : null))
    setAttempt((n) => n + 1)
  }, [asked])
  const current = read?.asked === asked ? read : { value: null, failed: false }
  return { ...current, retry }
}

/** What an open goal card lists: its sources, and its proposals however they ended. */
export function useBotGoalDetail(
  bot: Bot,
  goalId: string,
  open: boolean
): { value: BotGoalDetail | null; failed: boolean; retry: () => void } {
  return useGoalRead(bot, open ? 'bots.goals.show' : null, JSON.stringify({ goalId }))
}

/** The proposals a chat card names, as they stand now. */
export function useNamedProposals(
  bot: Bot | null,
  ids: readonly string[]
): GoalProposalView[] | null {
  return (
    useGoalRead<{ proposals: GoalProposalView[] }>(
      bot,
      'bots.proposals.list',
      JSON.stringify({ ids })
    ).value?.proposals ?? null
  )
}

/** The suggestion a chat card names, however it was answered, and the goal it became as that stands
 *  now; undefined until it is read. */
export function useNamedSuggestion(
  bot: Bot | null,
  id: string
): { suggestion: GoalSuggestion | null; goal: NamedGoal | null } | undefined {
  const read = useGoalRead<BotGoalsNamedRead>(
    bot,
    'bots.goals.list',
    JSON.stringify({ suggestionIds: [id] })
  ).value
  return read
    ? { suggestion: read.named?.[0] ?? null, goal: read.namedGoals?.[0] ?? null }
    : undefined
}

export function useBotFindings(
  bot: Bot,
  about: { proposalId: string } | { goalId: string; raw: true },
  open: boolean
): { findings: GoalFinding[] | null; failed: boolean; retry: () => void } {
  const { value, failed, retry } = useGoalRead<{ findings: GoalFinding[] }>(
    bot,
    open ? 'bots.findings.list' : null,
    JSON.stringify({ ...about, limit: 'raw' in about ? 200 : 20 })
  )
  return { findings: value?.findings ?? null, failed, retry }
}

const proposalsSeen = createBotStoredRecord<number>(
  'knotport.bots.goalProposalsSeen',
  (value): value is number => typeof value === 'number'
)

/** A proposal came since the owner last had this bot's goals open here. */
export function useUnseenProposal(botId: string, summary: BotGoalsSummary | undefined): boolean {
  const seenAt = proposalsSeen.useValue(botId) ?? 0
  return (summary?.newestProposalAt ?? 0) > seenAt
}

export function useMarkProposalsSeen(botId: string, summary: BotGoalsSummary | undefined): void {
  const newest = summary?.newestProposalAt
  useEffect(() => {
    if (newest !== undefined && newest > (proposalsSeen.read(botId) ?? 0)) {
      proposalsSeen.write(botId, newest)
    }
  }, [botId, newest])
}

const movedHint = createBotStoredRecord<boolean>(
  'knotport.bots.suggestionsMovedHint',
  (value): value is boolean => value === true
)

/** Said once per bot: where its suggestions went. It stays for as long as this view does. */
export function useSuggestionsMovedHint(botId: string, applies: boolean): boolean {
  const [first] = useState(() => movedHint.read(botId) !== true)
  const shown = first && applies
  useEffect(() => {
    if (shown) {
      movedHint.write(botId, true)
    }
  }, [botId, shown])
  return shown
}
