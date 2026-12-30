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

/** A goal as the chat card it came from names it, however it stands now. */
export type NamedGoal = Pick<Goal, 'id' | 'title' | 'status'> & { suggestionId: string }

export type BotGoalsRead = {
  goals: GoalListEntry[]
  /** Waiting for the owner's yes, newest first. */
  suggestions: GoalSuggestion[]
  /** When the next digest may come; null when no goal that is on has one. */
  nextDigestAt: number | null
  /** Its last few runs failed, and when it tries again; absent while they end well. */
  trouble?: { retryAt: number }
}

/** What a chat card asks for by suggestion, beside the list. */
export type BotGoalsNamedRead = BotGoalsRead & {
  named?: GoalSuggestion[]
  /** The goals those suggestions became, ended ones too. */
  namedGoals?: NamedGoal[]
}

export type GoalProposalView = GoalProposal & {
  /** Findings it cites. */
  evidenceCount: number
  /** A reversible action its owner allowed, taken without asking. */
  handledAlone: boolean
  /** The item that carries it, while it waits there: what snoozing it needs. */
  item?: { snoozedUntil: number | null; othersLastEventId: string }
  /** The briefing it is in, in place of an item; its Snooze is its own then. Absent from an older host. */
  rollupId?: string | null
  snoozedUntil?: number | null
  /** The one it is shown beside there, whose answer goes to it as well; null for one that stands for
   *  itself. */
  mergedInto?: string | null
  /** Said yes to, and the item it is worked under is still to be made: being made now, or tried again
   *  within the minute after it failed. Absent once that item is there. */
  start?: 'starting' | 'failed'
  /** The bot a Superagent named to start on it; null for the bot that proposed it. Absent from an older
   *  host, where it is always that one. */
  assigneeBotId?: string | null
  /** Addresses that show what it is about, such as each run one test failed in, first seen first. */
  links?: string[]
  /** It ended because this open item is already about the same. */
  coveredBy?: { itemUid: string; botId: string }
}

export type GoalProposalsRead = {
  proposals: GoalProposalView[]
  /** Of the ids asked for, the ones this bot has no proposal for. One in neither list was not read. */
  missing?: string[]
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
