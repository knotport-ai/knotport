// What every probe does: say what is newest now, and later say what is newer than that. Probes use no
// model. Each fact is typed by its source, so nothing here reads meaning into text.
import type { GoalFindingSource } from '../../../../shared/bots/bot-goals'

export type GoalFactFields = Readonly<Record<string, string | number | boolean | undefined>>

/** One thing that happened, as its source states it. */
export type GoalProbeFact = {
  source: GoalFindingSource
  /** Its stable id there: the same thing read twice, or by another route, has the same one. */
  key: string
  event: string
  /** Written by the host from the source's own fields. */
  summary: string
  url?: string
  occurredAt: number
  /** What other facts about the same pull request, issue, commit or thread share. */
  anchor?: string
  fields: GoalFactFields
}

export type GoalProbePoll = { facts: GoalProbeFact[]; watermark: string }

export type GoalProbeContext = { botId: string; signal: AbortSignal; now: number }

export type GoalProbeAdapter = {
  /** What is newest right now. It throws rather than guess, since an empty answer would later read
   *  as "from the beginning". */
  head: (target: Record<string, unknown>, context: GoalProbeContext) => Promise<string>
  /** Everything since `watermark`, through a cursor or a conditional request. */
  poll: (
    target: Record<string, unknown>,
    watermark: string,
    context: GoalProbeContext
  ) => Promise<GoalProbePoll>
  /** The least time between two polls; null for a source that calls Knotport instead. */
  minIntervalMs: number | null
}

/** A probe asked for more than it should ever read in one go stops here. */
export const PROBE_PAGE = 100

const WEIGHT = {
  /** Something ended, broke or was asked for. */
  outcome: 1.5,
  change: 1,
  /** Movement that rarely matters by itself. */
  activity: 0.5
} as const

const EVENT_WEIGHTS: Readonly<Record<string, number>> = {
  ci_failed: WEIGHT.outcome,
  pr_conflicted: WEIGHT.outcome,
  security_alert: WEIGHT.outcome,
  review_requested: WEIGHT.outcome,
  assigned: WEIGHT.outcome,
  mentioned: WEIGHT.outcome,
  review: WEIGHT.outcome,
  item_needs_you: WEIGHT.outcome,
  pr_updated: WEIGHT.activity,
  issue_updated: WEIGHT.activity,
  pr_pushed: WEIGHT.activity,
  message: WEIGHT.activity,
  reaction: WEIGHT.activity,
  commits_added: WEIGHT.activity,
  item_updated: WEIGHT.activity
}

/** By the kind of event, whether it is addressed to the owner, and whether it is on the default
 *  branch. */
export function goalFactWeight(fact: Pick<GoalProbeFact, 'event' | 'fields'>): number {
  return (
    (EVENT_WEIGHTS[fact.event] ?? WEIGHT.change) +
    (fact.fields.addressed_to_owner === true ? 1 : 0) +
    (fact.fields.branch_is_default === true ? 0.5 : 0)
  )
}

/** Things that happen once keep one key however they were read, so a poll and a pushed event about
 *  the same one are the same finding. */
export function onceKey(event: string, subject: string): string {
  return `${event}:${subject.toLowerCase()}`
}

const ONCE_EVENTS: ReadonlySet<string> = new Set([
  'pr_opened',
  'pr_merged',
  'issue_opened',
  'issue_created'
])

export const happensOnce = (event: string): boolean => ONCE_EVENTS.has(event)
