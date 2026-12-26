// How a proposal's row reads, its blast radius through the closed shape only the host writes.
import * as z from 'zod'
import {
  GOAL_ACTION_KINDS,
  GOAL_ALLOWED_ACTIONS,
  GOAL_PROPOSAL_STATES,
  GOAL_URGENCIES,
  type GoalProposal
} from '../../../shared/bots/bot-goals'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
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
    resolved_at: nullableNumber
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
}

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
      resolvedAt: at.resolved_at
    }
  ]
}
