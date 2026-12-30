// How a proposal's row reads, its blast radius through the closed shape only the host writes.
import * as z from 'zod'
import {
  GOAL_ACTION_KINDS,
  GOAL_ALLOWED_ACTIONS,
  GOAL_PROPOSAL_RESPONSES,
  GOAL_PROPOSAL_STATES,
  GOAL_STATUSES,
  GOAL_URGENCIES,
  GOAL_WORK_KINDS,
  type GoalStatus,
  type GoalWorkKind,
  type GoalProposal,
  type GoalProposalResponse
} from '../../../shared/bots/bot-goals'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { BotItemOwnerActor } from '../bot-items-input'
import { workKindOf } from './goal-same-work'
import { jsonColumn, nullableNumber, nullableText, type Row } from './goal-store-rows'

const BlastRadiusSchema = lazyZodSchema(() =>
  z.object({
    where: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('repo'), repo: z.string(), branch: z.string().optional() }),
      z.object({
        kind: z.literal('channel'),
        source: z.enum(['slack', 'linear', 'group']),
        name: z.string()
      }),
      z.object({ kind: z.literal('local') })
    ]),
    reach: z.enum(['local_worktree', 'draft_external', 'external_on_approval']),
    onAccept: z.enum([
      'bot_works_on_it',
      'draft_pr_ready_for_review',
      'patch_ready_for_review',
      'reply_ready_for_review',
      'local_change'
    ]),
    neverAutoMergesOrSends: z.literal(true)
  })
)

/** A yes as it was given: which one, and by whom from where. */
export type GoalStartAnswer = { response: GoalProposalResponse; by: BotItemOwnerActor }

const StartAnswerSchema = lazyZodSchema(() =>
  z.object({
    response: z.enum(GOAL_PROPOSAL_RESPONSES),
    by: z.object({
      kind: z.literal('owner'),
      device: z.string().optional(),
      person: z.object({ accountId: z.string(), name: z.string() }).optional()
    })
  })
)

const ProposalRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    goal_id: z.string(),
    cluster_id: nullableText,
    proposal_key: z.string(),
    title: z.string(),
    why: z.string(),
    ask: z.string(),
    action_kind: z.enum(GOAL_ACTION_KINDS),
    auto_action: z.enum(GOAL_ALLOWED_ACTIONS).nullable(),
    blast_radius: jsonColumn(BlastRadiusSchema),
    urgency: z.enum(GOAL_URGENCIES),
    rank: z.number(),
    state: z.enum(GOAL_PROPOSAL_STATES),
    item_uid: nullableText,
    dispatch_id: nullableText,
    worktree_id: nullableText,
    digest_id: nullableText,
    prep_state: z.enum(['running', 'ready', 'failed']).nullable(),
    prep_attempts: z.number(),
    prep_failure: nullableText,
    prepared_text: nullableText,
    pr_url: nullableText,
    expires_at: nullableNumber,
    created_at: z.number(),
    presented_at: nullableNumber,
    alerts: z.number(),
    evidence_count: z.number(),
    resolved_at: nullableNumber,
    snoozed_until: nullableNumber,
    rollup_id: nullableText,
    merged_into: nullableText,
    retired_item_uid: nullableText,
    retired_item_version: nullableNumber,
    retire_owed: z.number(),
    start_owed: z.number(),
    start_failures: z.number(),
    start_answer: jsonColumn(StartAnswerSchema).nullable().catch(null),
    decisions: z.number(),
    suggestion_id: nullableText,
    scope_key: nullableText,
    assignee_bot_id: nullableText,
    covered_item_uid: nullableText,
    work_kind: z.enum(GOAL_WORK_KINDS).nullable().catch(null),
    links_weak: z.number(),
    end_note: nullableText,
    conflict_note: nullableText,
    seen_at: z.number(),
    links: jsonColumn(z.array(z.string())),
    others_links: jsonColumn(z.array(z.string())),
    goal_status: z.enum(GOAL_STATUSES)
  })
)

/** A proposal with the bot it is for, and the worktree its draft was prepared in. */
export type StoredGoalProposal = GoalProposal & {
  botId: string
  worktreeId: string | null
  autoAction: (typeof GOAL_ALLOWED_ACTIONS)[number] | null
  /** Presenting it may alert its owner. */
  alerts: boolean
  evidenceCount: number
  snoozedUntil: number | null
  /** The briefing that shows it, in place of an item of its own. */
  rollupId: string | null
  /** The proposal of the same briefing it says the same as. */
  mergedInto: string | null
  /** The item that carried it before the briefing did, how that item stood then, and whether it is
   *  still to close. */
  retiredItemUid: string | null
  retiredItemVersion: number | null
  retireOwed: boolean
  /** Its owner said yes; the item that starts it is still to be made. */
  startOwed: boolean
  /** How often making it failed; it is tried again every minute. */
  startFailures: number
  /** What its owner said then; null once nothing is owed. */
  startAnswer: GoalStartAnswer | null
  /** How often its owner put it off or brought it back. */
  decisions: number
  /** The Look around suggestion it mirrors. */
  suggestionId: string | null
  /** Exactly what its work is on; null when the host can't tell. */
  scopeKey: string | null
  /** The bot that starts on it once its owner says yes; null for the bot that proposed it. */
  assigneeBotId: string | null
  /** The open item that already did the same, once this one ended for it. */
  coveredItemUid: string | null
  /** The addresses what it is about was seen under, first seen first. */
  links: string[]
  /** The ones among them that only another bot saw it under. */
  othersLinks: string[]
  /** They were read out of its text by an upgrade: shown, and proof of nothing. */
  linksWeak: boolean
  /** When what it is about was last seen: a failing run's own time. */
  seenAt: number
  /** The kind of work it asks for; null when nothing says. */
  workKind: GoalWorkKind | null
  /** What its item closes with, once Knotport ended it by itself. Such an item closes only untouched. */
  endNote: string | null
  /** What Knotport said on its item instead of ending it there, because its owner had acted on it. */
  conflictNote: string | null
  goalStatus: GoalStatus
}

/** The addresses of one proposal a read brings, and the most it keeps. */
export const LINKS_READ = 20
/** When what it is about was last seen: the newest of its links, or when it was proposed. */
export const SEEN_AT = `COALESCE((SELECT MAX(l.at) FROM goal_proposal_links l
  WHERE l.proposal_id = p.id), p.created_at)`
export const SELECT_PROPOSALS = `SELECT p.*, g.bot_id, g.status AS goal_status, ${SEEN_AT} AS seen_at,
    (SELECT COUNT(*) FROM goal_proposal_evidence e WHERE e.proposal_id = p.id) AS evidence_count,
    (SELECT json_group_array(url) FROM (SELECT l.url FROM goal_proposal_links l
      WHERE l.proposal_id = p.id ORDER BY l.rowid LIMIT ${LINKS_READ})) AS links,
    (SELECT json_group_array(l.url) FROM goal_proposal_links l
      WHERE l.proposal_id = p.id AND l.bot_id IS NOT NULL) AS others_links
  FROM goal_proposals p JOIN goals g ON g.id = p.goal_id`

/** Its owner may still answer it. */
export const isOpenProposal = ({ state }: Pick<StoredGoalProposal, 'state'>): boolean =>
  ['candidate', 'queued', 'presented'].includes(state)

export function proposalOf(row: Row): StoredGoalProposal[] {
  const parsed = ProposalRow.safeParse(row)
  if (!parsed.success || typeof row.bot_id !== 'string') {
    return []
  }
  const at = parsed.data
  return [
    {
      id: at.id,
      botId: row.bot_id,
      goalId: at.goal_id,
      clusterId: at.cluster_id,
      proposalKey: at.proposal_key,
      title: at.title,
      why: at.why,
      ask: at.ask,
      actionKind: at.action_kind,
      autoAction: at.auto_action,
      blastRadius: at.blast_radius,
      urgency: at.urgency,
      rank: at.rank,
      state: at.state,
      itemUid: at.item_uid,
      dispatchId: at.dispatch_id,
      worktreeId: at.worktree_id,
      digestId: at.digest_id,
      prepState: at.prep_state,
      prepAttempts: at.prep_attempts,
      prepFailure: at.prep_failure,
      preparedText: at.prepared_text,
      prUrl: at.pr_url,
      expiresAt: at.expires_at,
      createdAt: at.created_at,
      presentedAt: at.presented_at,
      alerts: at.alerts === 1,
      evidenceCount: at.evidence_count,
      resolvedAt: at.resolved_at,
      snoozedUntil: at.snoozed_until,
      rollupId: at.rollup_id,
      mergedInto: at.merged_into,
      retiredItemUid: at.retired_item_uid,
      retiredItemVersion: at.retired_item_version,
      retireOwed: at.retire_owed === 1,
      startOwed: at.start_owed === 1,
      startFailures: at.start_failures,
      startAnswer: at.start_answer,
      decisions: at.decisions,
      suggestionId: at.suggestion_id,
      scopeKey: at.scope_key,
      assigneeBotId: at.assignee_bot_id,
      coveredItemUid: at.covered_item_uid,
      links: at.links,
      othersLinks: at.others_links,
      linksWeak: at.links_weak === 1,
      seenAt: at.seen_at,
      // One from before kinds were kept says it by what it makes, or by how its title opens.
      workKind: at.work_kind ?? workKindOf(at.action_kind, at.title),
      endNote: at.end_note,
      conflictNote: at.conflict_note,
      goalStatus: at.goal_status
    }
  ]
}
