// What a goal watches: which adapter reads it, what each one needs, and the events that may be urgent.
import * as z from 'zod'
import { AUTOMATION_EVENT_KINDS } from '../automation-event-triggers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const URGENT_PREDICATES = 8

export const GOAL_PROBE_ADAPTERS = [
  'connector_event',
  'github_poll',
  'linear_cursor',
  'slack_cursor',
  'group_chat',
  'local_git',
  'items'
] as const
export type GoalProbeAdapterId = (typeof GOAL_PROBE_ADAPTERS)[number]

export const GitHubRepoName = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]+\/[a-z0-9._-]+$/, 'Name the repository as owner/repo')
)
export const GoalPlaceId = lazyZodSchema(() => z.string().trim().min(1).max(200))

/** What each probe reads. Strict, so a target can't smuggle in a field its adapter ignores. */
export const GoalProbeTargetSchemas = {
  connector_event: lazyZodSchema(() =>
    z
      .object({
        source: z.enum(['github', 'slack', 'linear']),
        events: z.array(z.string().max(60)).min(1).max(20),
        in: z.array(GoalPlaceId).max(10).optional()
      })
      .strict()
      .refine(
        ({ source, events }) => {
          const known: readonly string[] = AUTOMATION_EVENT_KINDS[source]
          return events.every((event) => known.includes(event))
        },
        { message: 'That source has no such event', path: ['events'] }
      )
  ),
  github_poll: lazyZodSchema(() =>
    z
      .object({
        repo: GitHubRepoName,
        what: z.enum(['pulls', 'issues', 'checks']),
        /** The branch or commit whose checks are read; the default branch when absent. */
        ref: z
          .string()
          .trim()
          .max(200)
          .regex(/^[A-Za-z0-9._/-]+$/)
          .optional()
      })
      .strict()
  ),
  linear_cursor: lazyZodSchema(() =>
    z.object({ team: GoalPlaceId.optional(), workspaceId: GoalPlaceId.optional() }).strict()
  ),
  slack_cursor: lazyZodSchema(() =>
    z.object({ channel: GoalPlaceId, thread: GoalPlaceId.optional() }).strict()
  ),
  group_chat: lazyZodSchema(() => z.object({ groupId: GoalPlaceId }).strict()),
  local_git: lazyZodSchema(() => z.object({ path: z.string().trim().min(1).max(2000) }).strict()),
  items: lazyZodSchema(() => z.object({}).strict())
} as const

export type GoalProbeTarget<K extends GoalProbeAdapterId> = z.infer<
  (typeof GoalProbeTargetSchemas)[K]
>

const FactValue = lazyZodSchema(() => z.union([z.string().max(200), z.number(), z.boolean()]))

/** One urgent candidate: an event kind, and typed fields that must equal these values. */
export const GoalUrgentPredicateSchema = lazyZodSchema(() =>
  z
    .object({
      event: z.string().trim().min(1).max(60),
      where: z.record(z.string().max(60), FactValue).optional()
    })
    .strict()
)
export type GoalUrgentPredicate = z.infer<typeof GoalUrgentPredicateSchema>

export const GoalProbeInputSchema = lazyZodSchema(() =>
  z
    .object({
      adapter: z.enum(GOAL_PROBE_ADAPTERS),
      target: z.record(z.string(), z.unknown()).default({}),
      urgentWhen: z.array(GoalUrgentPredicateSchema).max(URGENT_PREDICATES).default([])
    })
    .strict()
)
export type GoalProbeInput = z.infer<typeof GoalProbeInputSchema>

export type GoalProbe = {
  id: string
  adapter: GoalProbeAdapterId
  target: Record<string, unknown>
  watermarkAt: number
  urgentWhen: GoalUrgentPredicate[]
  failures: number
  backoffUntil: number | null
}
