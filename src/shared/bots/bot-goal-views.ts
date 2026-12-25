// What a client reads of a bot's goals. The host leaves out what only it needs.
import type { Goal, GoalEffectiveAutonomy, GoalProposal, GoalSuggestion } from './bot-goals'
import type { GoalProbe } from './bot-goal-probes'

export type GoalView = Goal & { now: GoalEffectiveAutonomy }

/** A goal in the list, with what it has open. */
export type GoalListEntry = GoalView & {
  /** Every proposal not yet answered, waiting for a digest or already in front of the owner. */
  openProposals: number
  /** The ones in front of the owner. */
  presentedProposals: number
  /** When its sources were last read; null before the first time. */
  checkedAt: number | null
}

export type BotGoalsRead = {
  goals: GoalListEntry[]
  /** Waiting for the owner's yes, newest first. */
  suggestions: GoalSuggestion[]
  /** When the next digest may come; null when no goal that is on has one. */
  nextDigestAt: number | null
}

export type GoalProposalView = GoalProposal & {
  /** Findings it cites. */
  evidenceCount: number
  /** A reversible action its owner allowed, taken without asking. */
  handledAlone: boolean
}

export type BotGoalDetail = {
  goal: GoalView
  probes: GoalProbe[]
  proposals: GoalProposalView[]
  runsToday: { total: number; urgent: number }
}

/** What a bot's activity says of its goals, for a dot and a summary line. */
export type BotGoalsSummary = {
  /** Goals that are on. */
  active: number
  /** Proposals in front of the owner. */
  proposals: number
  /** When the newest of them was put there. */
  newestProposalAt?: number
  /** Suggested goals waiting for the owner. */
  suggestions: number
}
