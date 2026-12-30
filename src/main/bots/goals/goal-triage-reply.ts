// What a triage run answered, read strictly: anything malformed or unknown is left out, and a name
// the run was not handed means nothing.
import * as z from 'zod'
import {
  GOAL_ACTION_KINDS,
  GOAL_ALLOWED_ACTIONS,
  GOAL_LIMITS,
  GOAL_URGENCIES,
  GOAL_WORK_KINDS
} from '../../../shared/bots/bot-goals'
import { GoalProbeInputSchema } from '../../../shared/bots/bot-goal-probes'
import { isQuietBotResult } from '../../../shared/bot-quiet-result'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

const MAX_REPLY = 60_000
const text = (max: number) => z.string().trim().min(1).max(max)
const Refs = lazyZodSchema(() => z.array(z.string().max(12)).max(GOAL_LIMITS.triageFindings))

const Group = lazyZodSchema(() =>
  z.object({ findings: Refs.min(1), title: text(GOAL_LIMITS.clusterTitle).optional() })
)
const Proposal = lazyZodSchema(() =>
  z
    .object({
      goal: z.string().max(12),
      title: text(GOAL_LIMITS.title),
      why: text(GOAL_LIMITS.why),
      ask: text(GOAL_LIMITS.ask),
      action: z.enum(GOAL_ACTION_KINDS).default('suggest'),
      /** What it says about itself only ever keeps it apart from another, so an unknown word is no reason
       *  to lose it. */
      kind: z.enum(GOAL_WORK_KINDS).optional().catch(undefined),
      target: z.string().trim().max(200).optional(),
      assign: z.string().trim().max(200).optional(),
      auto: z.enum(GOAL_ALLOWED_ACTIONS).optional(),
      urgency: z.enum(GOAL_URGENCIES).default('digest'),
      evidence: Refs.min(1)
    })
    // What runs unasked is done by the bot that proposes it, never by another one.
    .refine(({ assign, auto }) => assign === undefined || auto === undefined)
)
const Suggestion = lazyZodSchema(() =>
  z.object({
    title: text(GOAL_LIMITS.title),
    intent: text(GOAL_LIMITS.intent),
    preview: text(GOAL_LIMITS.preview),
    probes: z.array(GoalProbeInputSchema).max(GOAL_LIMITS.probes).default([])
  })
)

export type GoalReplyGroup = z.infer<typeof Group>
export type GoalReplyProposal = z.infer<typeof Proposal>
export type GoalReplySuggestion = z.infer<typeof Suggestion>

/** The reply's JSON object: the whole reply, its fenced block, or the span between its braces. */
export function replyObject(reply: string): Record<string, unknown> | null {
  if (reply.length > MAX_REPLY || isQuietBotResult(reply)) {
    return null
  }
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n\s*```/.exec(reply)?.[1]
  const braces = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)
  for (const candidate of [reply, fenced, braces]) {
    if (!candidate?.trim()) {
      continue
    }
    try {
      const value: unknown = JSON.parse(candidate)
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return { ...value }
      }
    } catch {
      // Another reading of the same reply may parse.
    }
  }
  return null
}

const each = <S extends z.ZodType>(schema: S, value: unknown, max: number): z.output<S>[] =>
  Array.isArray(value)
    ? value.slice(0, max).flatMap((entry: unknown) => {
        const parsed = schema.safeParse(entry)
        return parsed.success ? [parsed.data] : []
      })
    : []

export function readGoalTriageReply(reply: string): {
  groups: GoalReplyGroup[]
  proposals: GoalReplyProposal[]
} {
  const value = replyObject(reply)
  return {
    groups: each(Group, value?.groups, GOAL_LIMITS.triageFindings),
    proposals: each(Proposal, value?.proposals, GOAL_LIMITS.proposalsPerRun)
  }
}

export function readGoalSuggestionReply(reply: string): GoalReplySuggestion[] {
  return each(Suggestion, replyObject(reply)?.goals, GOAL_LIMITS.shelfSuggestions)
}
