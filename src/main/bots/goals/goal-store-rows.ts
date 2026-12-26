// How goal rows read: each column checked against its closed vocabulary, JSON through its schema, so
// a row a newer or damaged file holds is left out rather than trusted.
import * as z from 'zod'
import {
  GOAL_ALLOWED_ACTIONS,
  GOAL_AUTONOMY,
  GOAL_FEEDBACK_KINDS,
  GOAL_FINDING_SOURCES,
  GOAL_KINDS,
  GOAL_STATUSES,
  GOAL_SUGGESTION_ORIGINS,
  GoalDraftSchema,
  GoalPatchSchema,
  GoalScopeSchema,
  type Goal,
  type GoalFeedbackKind,
  type GoalFinding,
  type GoalSuggestion
} from '../../../shared/bots/bot-goals'
import {
  GOAL_PROBE_ADAPTERS,
  GoalUrgentPredicateSchema,
  type GoalProbe
} from '../../../shared/bots/bot-goal-probes'
import { GoalCadenceSchema } from '../../../shared/bots/bot-goal-cadence'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

export type Row = Record<string, unknown>

/** A JSON column read through its schema. */
export const jsonColumn = <S extends z.ZodType>(schema: S) =>
  z.string().transform((value, context): z.output<S> => {
    try {
      return schema.parse(JSON.parse(value))
    } catch {
      context.addIssue({ code: 'custom', message: 'unreadable JSON column' })
      return z.NEVER
    }
  })
export const nullableNumber = lazyZodSchema(() => z.number().nullable())
export const nullableText = lazyZodSchema(() => z.string().nullable())

const OriginSchema = lazyZodSchema(() =>
  z.object({
    path: z.enum(['chat', 'suggestion', 'item', 'pattern', 'migration']),
    ref: z.string().optional()
  })
)

const SuggestionDraftSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('create'), goal: GoalDraftSchema }),
    z.object({ kind: z.literal('change'), goalId: z.string(), patch: GoalPatchSchema })
  ])
)

const GoalRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    bot_id: z.string(),
    kind: z.enum(GOAL_KINDS),
    title: z.string(),
    intent: z.string(),
    autonomy: z.enum(GOAL_AUTONOMY),
    status: z.enum(GOAL_STATUSES),
    cadence: jsonColumn(GoalCadenceSchema),
    scope: jsonColumn(GoalScopeSchema),
    allowed_actions: jsonColumn(z.array(z.enum(GOAL_ALLOWED_ACTIONS))),
    group_conversation_id: nullableText,
    origin: jsonColumn(OriginSchema),
    observe_until: nullableNumber,
    created_at: z.number(),
    updated_at: z.number(),
    version: z.number()
  })
)

export function goalOf(row: Row): Goal[] {
  const parsed = GoalRow.safeParse(row)
  if (!parsed.success) {
    return []
  }
  const at = parsed.data
  return [
    {
      id: at.id,
      botId: at.bot_id,
      kind: at.kind,
      title: at.title,
      intent: at.intent,
      autonomy: at.autonomy,
      status: at.status,
      cadence: at.cadence,
      scope: at.scope,
      allowedActions: at.allowed_actions,
      groupConversationId: at.group_conversation_id,
      origin: at.origin,
      observeUntil: at.observe_until,
      createdAt: at.created_at,
      updatedAt: at.updated_at,
      version: at.version
    }
  ]
}

const ProbeRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    goal_id: z.string(),
    adapter: z.enum(GOAL_PROBE_ADAPTERS),
    target: jsonColumn(z.record(z.string(), z.unknown())),
    watermark: z.string(),
    watermark_at: z.number(),
    polled_at: z.number(),
    urgent_when: jsonColumn(z.array(GoalUrgentPredicateSchema)),
    backoff_until: nullableNumber,
    failures: z.number()
  })
)

/** A probe as the runner reads it: its goal, and the watermark its adapter explains. */
export type StoredGoalProbe = GoalProbe & { goalId: string; watermark: string; polledAt: number }

export function probeOf(row: Row): StoredGoalProbe[] {
  const parsed = ProbeRow.safeParse(row)
  if (!parsed.success) {
    return []
  }
  const at = parsed.data
  return [
    {
      id: at.id,
      goalId: at.goal_id,
      adapter: at.adapter,
      target: at.target,
      watermark: at.watermark,
      watermarkAt: at.watermark_at,
      polledAt: at.polled_at,
      urgentWhen: at.urgent_when,
      backoffUntil: at.backoff_until,
      failures: at.failures
    }
  ]
}

const FindingRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    bot_id: z.string(),
    source: z.enum(GOAL_FINDING_SOURCES),
    dedupe_key: z.string(),
    cluster_id: nullableText,
    summary: z.string(),
    url: nullableText,
    occurred_at: z.number(),
    first_seen_at: z.number(),
    last_reinforced_at: z.number(),
    reinforcements: z.number(),
    weight: z.number(),
    disclosure: z.enum(['L0', 'L1', 'L2']),
    audience: z.templateLiteral(['group:', z.string()]).or(z.literal('personal')),
    urgent_candidate: z.number(),
    state: z.enum(['live', 'archived'])
  })
)

export function findingOf(row: Row): GoalFinding[] {
  const parsed = FindingRow.safeParse(row)
  if (!parsed.success) {
    return []
  }
  const at = parsed.data
  return [
    {
      id: at.id,
      botId: at.bot_id,
      source: at.source,
      dedupeKey: at.dedupe_key,
      clusterId: at.cluster_id,
      summary: at.summary,
      url: at.url,
      occurredAt: at.occurred_at,
      firstSeenAt: at.first_seen_at,
      lastReinforcedAt: at.last_reinforced_at,
      reinforcements: at.reinforcements,
      weight: at.weight,
      disclosure: at.disclosure,
      audience: at.audience,
      urgentCandidate: at.urgent_candidate === 1,
      state: at.state
    }
  ]
}

const SuggestionRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    bot_id: z.string(),
    title: z.string(),
    intent: z.string(),
    preview: z.string(),
    draft: jsonColumn(SuggestionDraftSchema),
    origin: z.enum(GOAL_SUGGESTION_ORIGINS),
    state: z.enum(['open', 'enabled', 'dismissed']),
    created_at: z.number(),
    resolved_at: nullableNumber
  })
)

export function suggestionOf(row: Row): GoalSuggestion[] {
  const parsed = SuggestionRow.safeParse(row)
  if (!parsed.success) {
    return []
  }
  const { bot_id, created_at, resolved_at, ...rest } = parsed.data
  return [{ ...rest, botId: bot_id, createdAt: created_at, resolvedAt: resolved_at }]
}

export type GoalFeedbackRecord = {
  id: number
  botId: string
  goalId: string | null
  proposalId: string | null
  kind: GoalFeedbackKind
  title: string
  urgent: boolean
  at: number
}

const FeedbackRow = lazyZodSchema(() =>
  z.object({
    id: z.number(),
    bot_id: z.string(),
    goal_id: nullableText,
    proposal_id: nullableText,
    kind: z.enum(GOAL_FEEDBACK_KINDS),
    title: z.string(),
    urgent: z.number(),
    at: z.number()
  })
)

export function feedbackOf(row: Row): GoalFeedbackRecord[] {
  const parsed = FeedbackRow.safeParse(row)
  if (!parsed.success) {
    return []
  }
  const at = parsed.data
  return [
    {
      id: at.id,
      botId: at.bot_id,
      goalId: at.goal_id,
      proposalId: at.proposal_id,
      kind: at.kind,
      title: at.title,
      urgent: at.urgent === 1,
      at: at.at
    }
  ]
}
