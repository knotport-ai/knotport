// What a bot's looks found, and what the owner did with it. Pure: the store persists it.
import type { BotTidyUpSummary } from '../../shared/bot-memory/views'
import { botRunFailure } from './bot-run-failure-code'
import { areTwoFailuresOfRun, suggestionRevision } from './bot-suggestion-identity'
import type { Bot } from '../../shared/bot-types'
import type { GoalWorkKind } from '../../shared/bots/bot-goals'
import {
  botLookAround,
  lookAroundSupported,
  type BotUpNext,
  type Suggestion,
  type UpNextState
} from '../../shared/bots/bot-look-around'
import type { Sighting } from './goals/goal-same-work'

const DAY_MS = 24 * 60 * 60 * 1000
/** A dismissed title is refused this long. */
export const DISMISSED_FOR_MS = 30 * DAY_MS
/** An open suggestion this old is dropped even when looks keep failing. */
export const OPEN_FOR_MS = 3 * DAY_MS
/** Started titles a look is told about, so it learns what the owner acts on. */
export const STARTED_RECALL_MS = 14 * DAY_MS
const MAX_SUGGESTIONS = 200
const MAX_RUNS = 50

export type SuggestionStatus = 'open' | 'started' | 'dismissed' | 'replaced'

export type StoredSuggestion = Suggestion & {
  /** The look that made it, or last suggested it again. */
  runSessionId: string
  status: SuggestionStatus
  resolvedAt?: number
  /** Exactly what it is about, as its host found when it was listed. Absent from an older Knotport's. */
  sighting?: Sighting
}

export {
  ASLEEP_RETRY_AFTER_MS,
  backgroundRunSessionIds,
  lastRunStartedAt,
  slotTaken,
  withBackgroundRun,
  withoutBackgroundRun,
  type BackgroundRuns,
  type LookAroundRun
} from './bot-background-run-history'
import {
  withBackgroundRun,
  type BackgroundRuns,
  type LookAroundRun,
  type LookUsageLimit
} from './bot-background-run-history'

export type BotTidyUpState = BackgroundRuns & {
  last?: BotTidyUpSummary
  turnedOff?: string
  through?: number
  checkedAt?: number
  lastScheduledAt?: number
}

export type BotLookState = BackgroundRuns & {
  /** When the bot first had a conversation; looks start one interval after it. */
  armedAt?: number
  lastLookNowAt?: number
  suggestions: StoredSuggestion[]
  /** One per dismissed title for its 30 days, kept apart from `suggestions` so their cap never frees one. */
  dismissals: Dismissal[]
  /** When the owner last saw Up next; suggestions made after it count as new. */
  seenAt?: number
  tidyUp?: BotTidyUpState
  /** The bot's goal runs (triage and prep). They read as looks do, but are no look: Up next and the
   *  look schedule never count them. */
  goalRuns?: BackgroundRuns
}

/** `key` is what it was about (see `suggestionThing`); absent in a record from before links keyed it. */
export type Dismissal = {
  title: string
  key?: string
  workKind?: GoalWorkKind
  assigneeBotId?: string
  sighting?: Sighting
  at: number
}

export const EMPTY_BOT_LOOK: BotLookState = {
  runs: [],
  suggestions: [],
  dismissals: []
}

/** The newest look, stopped by its usage limit: continuing its session (at the reset, or by the
 *  owner) finishes that look, so it may still suggest. An older one would replace a newer list. */
export function continuable(state: BotLookState, run: LookAroundRun): boolean {
  return run.endedAt !== undefined && run.usageLimited !== undefined && state.runs.at(-1) === run
}

/** Open suggestions past their age become replaced; resolved ones past the dismiss window go. */
export function expired(state: BotLookState, now: number): BotLookState {
  const suggestions = state.suggestions
    .map((entry) =>
      entry.status === 'open' && now - entry.createdAt > OPEN_FOR_MS
        ? { ...entry, status: 'replaced' as const, resolvedAt: now }
        : entry
    )
    .filter(
      (entry) =>
        entry.status === 'open' || now - (entry.resolvedAt ?? entry.createdAt) <= DISMISSED_FOR_MS
    )
    .slice(-MAX_SUGGESTIONS)
  const dismissals = state.dismissals.filter((entry) => now - entry.at <= DISMISSED_FOR_MS)
  return { ...state, suggestions, dismissals }
}

export function beginRun(state: BotLookState, sessionId: string, now: number): BotLookState {
  return withBackgroundRun(state, sessionId, now, MAX_RUNS)
}

/** Open suggestions of earlier looks at the address of a run in which this look found another failure. */
export function besideNewFailure(state: BotLookState, sessionId: string): StoredSuggestion[] {
  const made = state.suggestions.filter((entry) => entry.runSessionId === sessionId)
  return state.suggestions.filter(
    (entry) =>
      entry.status === 'open' &&
      entry.runSessionId !== sessionId &&
      made.some((other) => areTwoFailuresOfRun(entry, other))
  )
}

/** A finished look replaces the open list with what it suggested; a failed one only adds. */
export function endRun(
  state: BotLookState,
  sessionId: string,
  now: number,
  error?: string,
  alerted = false,
  asleep = false,
  usageLimited?: LookUsageLimit,
  /** Suggestions whose own proposal still waits for the owner. One this look found another failure beside
   *  stays with it: the look says nothing of the first. */
  proposed: ReadonlySet<string> = new Set()
): BotLookState {
  const failure = error
    ? {
        error,
        ...(alerted ? { alerted: true as const } : {}),
        ...(asleep ? { asleep: true as const } : {}),
        ...(usageLimited && !asleep ? { usageLimited } : {})
      }
    : {}
  const runs = state.runs.map((run) =>
    run.sessionId === sessionId && run.endedAt === undefined
      ? { ...run, endedAt: now, ...failure }
      : run
  )
  const beside = besideNewFailure(state, sessionId).filter(({ id }) => proposed.has(id))
  const suggestions = error
    ? state.suggestions
    : state.suggestions.map((entry) =>
        entry.status === 'open' && entry.runSessionId !== sessionId && !beside.includes(entry)
          ? { ...entry, status: 'replaced' as const, resolvedAt: now }
          : entry
      )
  return expired({ ...state, runs, suggestions }, now)
}

function visible(entry: StoredSuggestion): Suggestion {
  return {
    id: entry.id,
    title: entry.title,
    why: entry.why,
    ask: entry.ask,
    ...(entry.link ? { link: entry.link } : {}),
    ...(entry.source ? { source: entry.source } : {}),
    ...(entry.workKind ? { workKind: entry.workKind } : {}),
    ...(entry.assigneeBotId ? { assigneeBotId: entry.assigneeBotId } : {}),
    ...(entry.proposalId ? { proposalId: entry.proposalId } : {}),
    revision: suggestionRevision(entry),
    createdAt: entry.createdAt
  }
}

export function upNextItems(state: BotLookState, now: number): Suggestion[] {
  return expired(state, now)
    .suggestions.filter((entry) => entry.status === 'open')
    .map(visible)
}

export function upNextState(state: BotLookState, nextAt: number | undefined): UpNextState {
  const current = state.runs.find((run) => run.endedAt === undefined)
  const last = state.runs.toReversed().find((run) => run.endedAt !== undefined)
  return {
    running: current !== undefined,
    ...(current ? { runSessionId: current.sessionId } : {}),
    seenAt: state.seenAt ?? 0,
    ...(last?.endedAt !== undefined
      ? { lastLookedAt: last.endedAt, tookMs: last.endedAt - last.startedAt }
      : {}),
    ...(last ? { lastSessionId: last.sessionId } : {}),
    ...(last?.error ? { error: last.error, failure: botRunFailure(last.error) } : {}),
    ...(nextAt !== undefined ? { nextAt } : {})
  }
}

/** What the next look is told: what is still listed, what the owner started, what they dismissed. */
export function lookHistory(state: BotLookState, now: number) {
  const titles = (status: SuggestionStatus, within: number) =>
    state.suggestions
      .filter(
        (entry) => entry.status === status && now - (entry.resolvedAt ?? entry.createdAt) <= within
      )
      .map((entry) => entry.title)
  return {
    open: titles('open', OPEN_FOR_MS),
    started: titles('started', STARTED_RECALL_MS),
    dismissed: state.dismissals
      .filter((entry) => now - entry.at <= DISMISSED_FOR_MS)
      .map((entry) => entry.title)
  }
}

export type LookHistory = ReturnType<typeof lookHistory>

export function lookAroundOn(bot: Pick<Bot, 'agent' | 'lookAround'>): boolean {
  return botLookAround(bot).on && lookAroundSupported(bot.agent)
}

/** The bot's Up next as clients draw it; undefined while Look around is off or can't run. */
export function lookAroundUpNext(
  store: { get: (botId: string) => BotLookState },
  bot: Pick<Bot, 'id' | 'agent' | 'lookAround'>,
  now: number,
  nextAt?: number,
  /** A slot is owed now and starts once the host is in full wake. */
  dueNow = false
): BotUpNext | undefined {
  if (!lookAroundOn(bot)) {
    return undefined
  }
  const state = store.get(bot.id)
  const upNext = upNextState(state, nextAt)
  return {
    state: dueNow && !upNext.running ? { ...upNext, dueNow: true } : upNext,
    items: upNextItems(state, now)
  }
}
