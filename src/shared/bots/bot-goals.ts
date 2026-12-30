// Goals: what a bot keeps watching for its owner, the findings it gathers, and the proposals it
// brings. What to watch, what counts as urgent and what to propose are data a bot writes and its
// owner confirms; the host only knows the closed vocabularies below.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { SUGGESTION_LIMITS } from './bot-look-around'
import { GoalCadenceSchema } from './bot-goal-cadence'
import { GitHubRepoName, GoalPlaceId, GoalProbeInputSchema } from './bot-goal-probes'

export const GOAL_KINDS = ['default', 'custom'] as const
export type GoalKind = (typeof GOAL_KINDS)[number]

/** Observe only proposes; prep may also prepare drafts in an isolated worktree; auto-safe may also
 *  take the reversible actions its owner ticked. */
export const GOAL_AUTONOMY = ['observe', 'prep', 'auto_safe'] as const
export type GoalAutonomy = (typeof GOAL_AUTONOMY)[number]

export const GOAL_STATUSES = ['active', 'paused', 'archived'] as const
export type GoalStatus = (typeof GOAL_STATUSES)[number]

/** Every action a goal can be allowed to take unasked; each is reversible. Merging, marking ready,
 *  pushing to a shared branch and sending anything to people are absent, so they can't be allowed. */
export const GOAL_ALLOWED_ACTIONS = [
  'local_worktree_edit',
  'draft_pr_open',
  'item_manage',
  'memory_write',
  'rerun_ci'
] as const
export type GoalAllowedAction = (typeof GOAL_ALLOWED_ACTIONS)[number]

export const GOAL_FINDING_SOURCES = ['github', 'slack', 'linear', 'group', 'git', 'items'] as const
export type GoalFindingSource = (typeof GOAL_FINDING_SOURCES)[number]

export const GOAL_ACTION_KINDS = [
  'suggest',
  'draft_pr',
  'doc_patch',
  'reply_draft',
  'local_action'
] as const
export type GoalActionKind = (typeof GOAL_ACTION_KINDS)[number]

/** What kind of work a proposal asks for. Reading a change over and writing one are two pieces of work,
 *  even on one pull request. */
export const GOAL_WORK_KINDS = ['review', 'change', 'reply'] as const
export type GoalWorkKind = (typeof GOAL_WORK_KINDS)[number]

/** Actions a prep worker can have ready before the owner sees the proposal. */
export const GOAL_PREPARED_ACTION_KINDS: ReadonlySet<GoalActionKind> = new Set([
  'draft_pr',
  'doc_patch',
  'reply_draft'
])

export const GOAL_URGENCIES = ['digest', 'urgent'] as const
export type GoalUrgency = (typeof GOAL_URGENCIES)[number]

export const GOAL_PROPOSAL_STATES = [
  'candidate',
  'queued',
  'presented',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
  'done'
] as const
export type GoalProposalState = (typeof GOAL_PROPOSAL_STATES)[number]

export const GOAL_FEEDBACK_KINDS = [
  'not_now',
  'less_like_this',
  'auto_draft_next',
  'accepted',
  'dismissed_suggestion',
  'snooze'
] as const
export type GoalFeedbackKind = (typeof GOAL_FEEDBACK_KINDS)[number]

export const GOAL_PROPOSAL_RESPONSES = [
  'accept',
  'not_now',
  'less_like_this',
  'auto_draft_next'
] as const
export type GoalProposalResponse = (typeof GOAL_PROPOSAL_RESPONSES)[number]

/** How freely a finding may leave this computer; the host decides it from the text. */
export type GoalDisclosure = 'L0' | 'L1' | 'L2'

/** Whose sources a finding came from: the owner's own, or one group's. Never rewritten. */
export type GoalAudience = 'personal' | `group:${string}`

const DAY_MS = 24 * 60 * 60 * 1000

export const GOAL_LIMITS = {
  title: SUGGESTION_LIMITS.title,
  intent: 500,
  why: SUGGESTION_LIMITS.why,
  ask: SUGGESTION_LIMITS.ask,
  summary: 240,
  preview: 200,
  key: 400,
  clusterTitle: 120,
  probes: 12,
  evidence: 20,
  goalsPerBot: 50,
  /** Findings one bot keeps live; past it the weakest and oldest are archived. */
  liveFindings: 2000,
  /** Findings one triage run is handed. */
  triageFindings: 60,
  proposalsPerRun: 5,
  digestProposals: 3,
  triageRunsPerDay: 8,
  urgentTriageRunsPerDay: 4,
  urgentPerGoalPerDay: 2,
  shelfSuggestions: 3,
  /** Proposals a briefing lists at once; the rest open from under them. */
  rollupVisible: 5,
  /** Proposals one briefing takes, which is also all a triage run is handed. */
  rollupProposals: 24,
  /** With this many or fewer a briefing needs no triage run. */
  rollupUntriaged: 3,
  /** Triage runs all briefings of one computer may have in a day. */
  rollupRunsPerDay: 2,
  /** Urgent cards all bots of one computer together may send in a day, wherever they show; past it they
   *  wait for a briefing or a digest. */
  urgentCardsPerDay: 3
} as const

export const GOAL_TIMES = {
  /** A new goal only observes this long, so its owner sees its judgment before it acts. */
  calibration: 7 * DAY_MS,
  weakFinding: 7 * DAY_MS,
  finding: 14 * DAY_MS,
  archivedFinding: 90 * DAY_MS,
  queuedProposal: 3 * DAY_MS,
  presentedProposal: 7 * DAY_MS,
  notNow: 14 * DAY_MS,
  urgentFreshness: 4 * 60 * 60 * 1000,
  /** How long a plan waits to be confirmed. */
  plan: DAY_MS,
  patternSuggestion: 7 * DAY_MS
} as const

/** Where a goal's work may land; a proposal outside it is refused. */
export const GoalScopeSchema = lazyZodSchema(() =>
  z
    .object({
      repos: z.array(GitHubRepoName).max(20).default([]),
      places: z
        .array(z.object({ source: z.enum(['slack', 'linear', 'group']), id: GoalPlaceId }).strict())
        .max(20)
        .default([]),
      worktree: z.literal('isolated').default('isolated')
    })
    .strict()
)
export type GoalScope = z.infer<typeof GoalScopeSchema>

const text = (max: number) => z.string().trim().min(1).max(max)

/** A goal as it is first asked for; confirming one creates it. */
export const GoalDraftSchema = lazyZodSchema(() =>
  z
    .object({
      title: text(GOAL_LIMITS.title),
      intent: text(GOAL_LIMITS.intent),
      autonomy: z.enum(GOAL_AUTONOMY).default('observe'),
      cadence: GoalCadenceSchema.optional(),
      scope: GoalScopeSchema.optional(),
      allowedActions: z.array(z.enum(GOAL_ALLOWED_ACTIONS)).default([]),
      probes: z.array(GoalProbeInputSchema).max(GOAL_LIMITS.probes).default([]),
      /** Group goals are not open yet: any value is refused. */
      groupConversationId: z.string().max(200).nullable().optional()
    })
    .strict()
)
export type GoalDraft = z.infer<typeof GoalDraftSchema>

export const GoalPatchSchema = lazyZodSchema(() =>
  z
    .object({
      title: text(GOAL_LIMITS.title).optional(),
      intent: text(GOAL_LIMITS.intent).optional(),
      autonomy: z.enum(GOAL_AUTONOMY).optional(),
      status: z.enum(GOAL_STATUSES).optional(),
      cadence: GoalCadenceSchema.optional(),
      allowedActions: z.array(z.enum(GOAL_ALLOWED_ACTIONS)).optional()
    })
    .strict()
)
export type GoalPatch = z.infer<typeof GoalPatchSchema>

export type GoalOrigin = {
  path: 'chat' | 'suggestion' | 'item' | 'pattern' | 'migration'
  ref?: string
}

export type Goal = {
  id: string
  botId: string
  kind: GoalKind
  title: string
  intent: string
  autonomy: GoalAutonomy
  status: GoalStatus
  cadence: z.infer<typeof GoalCadenceSchema>
  scope: GoalScope
  allowedActions: GoalAllowedAction[]
  groupConversationId: string | null
  origin: GoalOrigin
  /** When calibration ends; null once it has, or for a goal that never had one. */
  observeUntil: number | null
  createdAt: number
  updatedAt: number
  version: number
}

/** The autonomy in force now, and when the chosen one starts, so a client can say so. */
export type GoalEffectiveAutonomy = {
  effective: GoalAutonomy
  calibrating: boolean
  chosenFrom: number | null
}

export function goalCalibrating(goal: Pick<Goal, 'observeUntil'>, now: number): boolean {
  return goal.observeUntil !== null && now < goal.observeUntil
}

/** During calibration every goal observes, whatever its owner chose. */
export function effectiveGoalAutonomy(
  goal: Pick<Goal, 'autonomy' | 'observeUntil'>,
  now: number
): GoalEffectiveAutonomy {
  const calibrating = goalCalibrating(goal, now)
  return {
    effective: calibrating ? 'observe' : goal.autonomy,
    calibrating,
    chosenFrom: calibrating && goal.autonomy !== 'observe' ? goal.observeUntil : null
  }
}

export type GoalFinding = {
  id: string
  botId: string
  source: GoalFindingSource
  dedupeKey: string
  clusterId: string | null
  summary: string
  url: string | null
  occurredAt: number
  firstSeenAt: number
  lastReinforcedAt: number
  reinforcements: number
  weight: number
  disclosure: GoalDisclosure
  audience: GoalAudience
  /** It matched one of its probe's urgent predicates. */
  urgentCandidate: boolean
  state: 'live' | 'archived'
}

/** What accepting a proposal does, by code; clients say it in the reader's language. */
export type BlastRadiusOnAccept =
  | 'bot_works_on_it'
  | 'draft_pr_ready_for_review'
  | 'patch_ready_for_review'
  | 'reply_ready_for_review'
  | 'local_change'

/** Where a proposal's work lands. The host computes it; no caller can supply one. */
export type BlastRadius = {
  where:
    | { kind: 'repo'; repo: string; branch?: string }
    | { kind: 'channel'; source: 'slack' | 'linear' | 'group'; name: string }
    | { kind: 'local' }
  reach: 'local_worktree' | 'draft_external' | 'external_on_approval'
  onAccept: BlastRadiusOnAccept
  neverAutoMergesOrSends: true
}

export type GoalProposal = {
  id: string
  goalId: string
  clusterId: string | null
  proposalKey: string
  title: string
  why: string
  ask: string
  actionKind: GoalActionKind
  blastRadius: BlastRadius
  urgency: GoalUrgency
  rank: number
  state: GoalProposalState
  itemUid: string | null
  dispatchId: string | null
  digestId: string | null
  /** Its draft is being prepared, is ready, or could not be. */
  prepState: 'running' | 'ready' | 'failed' | null
  prepAttempts: number
  prepFailure: string | null
  /** The reply it drafted, or what its draft changes. */
  preparedText: string | null
  prUrl: string | null
  expiresAt: number | null
  createdAt: number
  presentedAt: number | null
  resolvedAt: number | null
}

export const GOAL_SUGGESTION_ORIGINS = ['shelf', 'pattern', 'item', 'chat'] as const
export type GoalSuggestionOrigin = (typeof GOAL_SUGGESTION_ORIGINS)[number]

/** What confirming a suggestion does: start a goal, or change one the bot may not change itself. */
export type GoalSuggestionDraft =
  | { kind: 'create'; goal: GoalDraft }
  | { kind: 'change'; goalId: string; patch: GoalPatch }

export type GoalSuggestion = {
  id: string
  botId: string
  title: string
  intent: string
  preview: string
  draft: GoalSuggestionDraft
  origin: GoalSuggestionOrigin
  state: 'open' | 'enabled' | 'dismissed'
  createdAt: number
  resolvedAt: number | null
}
