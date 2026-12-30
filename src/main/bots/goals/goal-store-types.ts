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
import type { ActiveWork, BesideWork } from './goal-active-work'
import type { GoalListedSuggestion } from './goal-carried-suggestion'
import type { GoalRefusal } from './goal-findings'
import type { OpenItems } from './goal-open-item'
import type { StoredGoalProposal } from './goal-proposal-row'
import type { ItemVersions } from './goal-proposal-targets'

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
  /** Already answered here or on another device. Or already under way somewhere else, so this yes started
   *  nothing: `ended` are the proposals that ended for it, as they stood. */
  | { ok: true; handled: true; proposal: StoredGoalProposal; ended?: StoredGoalProposal[] }
  /** The proposal still waits. `taken`: what does this already. `beside`: what may, which its owner is told
   *  of; a yes that says so starts it. `unlike`: it is not what Up next lists. */
  | (GoalRefusal & { taken?: ActiveWork; beside?: BesideWork; unlike?: true })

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
  /** What the items file said was open, so a yes starts nothing that is already under way. */
  openItems?: OpenItems
  /** How the items that carry these stood then. */
  itemVersions?: ItemVersions
  /** It was given in Up next, where its owner sees it before any item or briefing asks for it, as it is
   *  listed there. */
  listed?: GoalListedSuggestion
  /** Its item went on before this was read there, so nothing holds the yes back any more. */
  started?: boolean
  /** The open work beside it that its owner was told of, by what they were told it with. */
  confirmBeside?: readonly string[]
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
  taken: 'Something here already covers this, so it was not proposed again.',
  full: `You already proposed ${GOAL_LIMITS.proposalsPerRun} this time. Stop here.`,
  autoAction: 'Your owner has not allowed that action to run without asking.',
  autoAssigned:
    'What runs without asking is always your own. Leave out auto, or do not assign it to another bot.',
  gone: 'No such open proposal.',
  archived: 'That goal has ended, so nothing was changed.',
  moving: 'It is still moving here from its item. Try again in a moment.',
  preparing: 'It is still being prepared. Try again in a moment.',
  elsewhere: 'It is not in this briefing any more, so nothing was changed.',
  theirs:
    'Your owner acted on the item that asks for this. Settle it on that item instead of taking it back.',
  covered: 'Something open already covers this, so nothing was started.',
  unlike: 'It is not what Up next lists any more, so nothing was started.',
  besideDraft: 'Something open on the same thing may cover this already.',
  beside:
    'Something open on the same thing may be this work already. Say yes again to start this too.'
} as const

export const GOAL_PLAN_REFUSALS = {
  gone: 'That plan is not kept any more. Ask for a new one.',
  size: `A plan takes one to ${GOAL_CARD_ROWS} proposals.`,
  answered: 'One of them no longer waits for an answer. Read "cos proposals" again.',
  twice: 'Name one proposal of each group that says the same thing.',
  same: 'Two of them are about the same thing, so only one can start:',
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
