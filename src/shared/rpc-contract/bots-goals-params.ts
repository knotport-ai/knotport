import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  GOAL_ACTION_KINDS,
  GOAL_FINDING_SOURCES,
  GOAL_LIMITS,
  GOAL_PROPOSAL_RESPONSES,
  GOAL_URGENCIES,
  GOAL_WORK_KINDS,
  GoalDraftSchema,
  GoalPatchSchema
} from '../bots/bot-goals'
import { GOAL_CARD_ROWS } from '../bots/bot-goal-rollup-cards'
import { ConfirmBeside } from './bot-item-identifiers'
import { OptionalString, requiredString } from './rpc-param-primitives'

const text = (max: number, missing: string) => z.string().trim().min(1, missing).max(max)
const id = (missing: string) => text(200, missing)
const webLink = () =>
  z
    .string()
    .trim()
    .max(2048)
    .refine((value) => /^https?:\/\//i.test(value), 'The link must be an http(s) URL')

/** A bot asks its owner for a goal; nothing starts until they confirm it. */
export const BotGoalPropose = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from the bot's chat."),
    goal: GoalDraftSchema,
    preview: z.string().trim().max(GOAL_LIMITS.preview).optional()
  })
)

/** A goal for the owner's shelf, from something the bot saw repeat. */
export const BotGoalSuggest = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from the bot's chat."),
    goal: GoalDraftSchema,
    /** One line on what its digest would say. */
    preview: text(GOAL_LIMITS.preview, 'Missing preview')
  })
)

/** The owner's yes, with anything they changed on the way. */
export const BotGoalConfirm = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id'),
    edits: GoalPatchSchema.omit({ status: true }).optional()
  })
)

export const BotGoalSuggestionAct = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id')
  })
)

/** Asks the bot to fill its shelf now, when this computer has room for a run. */
export const BotGoalRefreshSuggestions = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id') })
)

export const BotGoalList = lazyZodSchema(() =>
  z.object({
    /** Absent: the bot whose chat ran the command. */
    botId: OptionalString,
    callerSessionId: OptionalString,
    archived: z.boolean().optional(),
    /** Suggestions to read however they ended, for a card that shows one. */
    suggestionIds: z.array(id('Missing suggestion id')).max(20).optional()
  })
)

export const BotGoalShow = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    goalId: requiredString('Missing goal id')
  })
)

/** The owner's change applies at once; a bot's waits for them. */
export const BotGoalUpdate = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    goalId: requiredString('Missing goal id'),
    patch: GoalPatchSchema.refine(
      (patch) => Object.values(patch).some((value) => value !== undefined),
      'Name something to change'
    )
  })
)

export const BotGoalArchive = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    goalId: requiredString('Missing goal id')
  })
)

/** Something the bot came across. The host decides who it may be shown to. */
export const BotFindingRecord = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from the bot's chat."),
    source: z.enum(GOAL_FINDING_SOURCES),
    key: text(GOAL_LIMITS.key, 'Missing key'),
    summary: text(GOAL_LIMITS.summary, 'Missing summary'),
    url: webLink().optional(),
    goalIds: z.array(id('Missing goal id')).max(GOAL_LIMITS.goalsPerBot).default([])
  })
)

export const BotFindingLink = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from the bot's chat."),
    findingIds: z.array(id('Missing finding id')).min(1).max(GOAL_LIMITS.triageFindings),
    /** An existing group; absent starts a new one. */
    clusterId: OptionalString,
    title: z.string().trim().max(GOAL_LIMITS.clusterTitle).optional()
  })
)

export const BotFindingList = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    goalId: OptionalString,
    clusterId: OptionalString,
    /** Only what this proposal cites. */
    proposalId: OptionalString,
    /** Archived ones too. */
    raw: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional()
  })
)

/** A bot's proposals in front of its owner, or the named ones however they ended. */
export const BotProposalList = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    goalId: OptionalString,
    ids: z.array(id('Missing proposal id')).max(GOAL_CARD_ROWS).optional()
  })
)

export const BotProposalDraft = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from the bot's chat."),
    goalId: requiredString('Missing goal id'),
    title: text(GOAL_LIMITS.title, 'Missing title'),
    why: text(GOAL_LIMITS.why, 'Missing why'),
    ask: text(GOAL_LIMITS.ask, 'Missing ask'),
    actionKind: z.enum(GOAL_ACTION_KINDS),
    /** The repository or place its work goes to; the host checks it against the goal. */
    target: OptionalString,
    /** The bot that would start on it, for the Superagent, which alone hands work to others. */
    assign: OptionalString,
    /** What kind of work it is, so a review and a fix of one thing are told apart. */
    workKind: z.enum(GOAL_WORK_KINDS).optional(),
    urgency: z.enum(GOAL_URGENCIES).default('digest'),
    evidence: z.array(id('Missing finding id')).min(1).max(GOAL_LIMITS.evidence)
  })
)

export const BotProposalWithdraw = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from the bot's chat."),
    proposalId: requiredString('Missing proposal id'),
    reason: text(GOAL_LIMITS.why, 'Missing reason')
  })
)

/** Other bots' proposals of the same thing that the owner was shown as answered with this one. The host
 *  answers no other, so a client that shows none names none. */
const covers = () => z.array(id('Missing proposal id')).max(GOAL_CARD_ROWS).optional()

/** The briefing an answer was given in: refused once that one has the proposal no more. Unset for one
 *  given anywhere else. */
const answeredIn = () => id('Missing briefing id').optional()

/** The owner's answer to a proposal, once; answering again changes nothing. */
export const BotProposalRespond = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    proposalId: requiredString('Missing proposal id'),
    response: z.enum(GOAL_PROPOSAL_RESPONSES),
    /** With auto_draft_next: the owner confirmed that this goal may prepare drafts from now on. */
    allowDrafts: z.boolean().optional(),
    covers: covers(),
    rollupId: answeredIn(),
    confirmBeside: ConfirmBeside
  })
)

/** Puts a briefed proposal off, or brings it back; one an item carries is snoozed on the item. */
export const BotProposalSnooze = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    proposalId: requiredString('Missing proposal id'),
    until: z.number().int().positive().nullable(),
    covers: covers(),
    rollupId: answeredIn()
  })
)

/** One plan the Superagent drew up, as its host keeps it. */
export const BotProposalPlan = lazyZodSchema(() =>
  z.object({
    /** The Superagent that drew it up. */
    botId: requiredString('Missing bot id'),
    planId: requiredString('Missing plan id')
  })
)

/** The owner's one yes to a whole plan. Strict: what it answers is the host's to know, so a client can
 *  neither add a proposal nor change an answer. */
export const BotProposalPlanConfirm = lazyZodSchema(() =>
  z
    .object({
      botId: requiredString('Missing bot id'),
      planId: requiredString('Missing plan id'),
      confirmBeside: ConfirmBeside
    })
    .strict()
)

export type BotGoalUpdateParams = z.infer<typeof BotGoalUpdate>
export type BotGoalConfirmParams = z.infer<typeof BotGoalConfirm>
export type BotProposalRespondParams = z.infer<typeof BotProposalRespond>
export type BotProposalPlanConfirmParams = z.infer<typeof BotProposalPlanConfirm>
