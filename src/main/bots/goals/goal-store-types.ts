// What the goal store takes and answers. A refusal is a value whose words the caller may show.
import {
  GOAL_LIMITS,
  type Goal,
  type GoalDraft,
  type GoalKind,
  type GoalOrigin,
  type GoalScope
} from '../../../shared/bots/bot-goals'
import type { GoalProbeInput } from '../../../shared/bots/bot-goal-probes'
import { GOAL_CARD_ROWS } from '../../../shared/bots/bot-goal-rollup-cards'
import type { BotItemOwnerActor } from '../bot-items-input'
import type { GoalRefusal } from './goal-findings'
import type { StoredGoalProposal } from './goal-proposal-row'

/** A probe with what was newest when its goal was made. */
export type GoalProbeStart = GoalProbeInput & { watermark: string }

export type GoalCreateInput = {
  botId: string
  kind: GoalKind
  draft: GoalDraft
  scope: GoalScope
  origin: GoalOrigin
  probes: readonly GoalProbeStart[]
  /** False only for the default goal, which already ran as Look around. */
  calibrates: boolean
}

export type GoalOutcome = { ok: true; goal: Goal } | GoalRefusal

export type GoalResponseOutcome =
  | {
      ok: true
      proposal: StoredGoalProposal
      goal: Goal | null
      /** Other bots' proposals of the same thing, answered with it. */
      also: StoredGoalProposal[]
    }
  /** Already answered here or on another device. */
  | { ok: true; handled: true; proposal: StoredGoalProposal }
  | GoalRefusal

/** What an owner's answer says besides which it is. */
export type GoalAnswering = {
  /** Other bots' proposals of the same thing they were shown beside it, and the only others it reaches. */
  covers?: readonly string[]
  /** Who said it, for the item. */
  by?: BotItemOwnerActor
  /** The briefing it was given in, which must still have the proposal. Unset, it was given elsewhere. */
  rollupId?: string
  /** The item it was read from, which must still carry the proposal. An answer given anywhere else
   *  waits until such an item is read. */
  itemUid?: string
}

export const GOAL_REFUSALS = {
  group: 'Goals for a group are not available yet.',
  full: `This bot already has ${GOAL_LIMITS.goalsPerBot} goals. Archive one first.`,
  secret: 'The goal looks like it contains a credential. Leave secrets out.',
  gone: 'No such goal.',
  watermark: 'A source could not say what is newest, so the goal was not made.',
  defaultGoal: 'The default goal can be paused, not archived.'
} as const

export const GOAL_PROPOSAL_REFUSALS = {
  goal: 'That goal is not one of yours, or it is not active.',
  evidence: 'Cite at least one finding of this goal with --evidence.',
  unknownEvidence:
    'A cited finding does not exist, or came from other sources than this goal reads.',
  secret: 'The proposal looks like it contains a credential. Leave secrets out.',
  declined: 'Your owner passed on this recently. Do not propose it again, in any wording.',
  handled: 'Your owner already took this one up.',
  full: `You already proposed ${GOAL_LIMITS.proposalsPerRun} this time. Stop here.`,
  autoAction: 'Your owner has not allowed that action to run without asking.',
  gone: 'No such open proposal.',
  archived: 'That goal has ended, so nothing was changed.',
  moving: 'It is still moving here from its item. Try again in a moment.',
  elsewhere: 'It is not in this briefing any more, so nothing was changed.'
} as const

export const GOAL_PLAN_REFUSALS = {
  gone: 'That plan is not kept any more. Ask for a new one.',
  size: `A plan takes one to ${GOAL_CARD_ROWS} proposals.`,
  answered: 'One of them no longer waits for an answer. Read "cos proposals" again.',
  twice: 'Name one proposal of each group that says the same thing.',
  paused: 'The goal behind one of them, or behind one that says the same, is paused. Leave it out:',
  moving: 'One of them is still moving here from its item. Try again in a moment.'
} as const

export const GOAL_SUGGESTION_REFUSALS = {
  dismissed: 'Your owner dismissed this suggestion. Do not offer it again.',
  exists: 'Your owner already turned this into a goal.',
  shelfFull: `You already have ${GOAL_LIMITS.shelfSuggestions} suggestions waiting. Stop here.`,
  tooSoon: 'You offered a goal like this within the last week. Wait before offering another.',
  secret: 'The suggestion looks like it contains a credential. Leave secrets out.',
  gone: 'No such open suggestion.'
} as const
