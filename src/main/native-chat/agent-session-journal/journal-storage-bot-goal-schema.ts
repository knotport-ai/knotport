import { z } from 'zod'
import {
  GoalPlanCardSchema,
  StoredGoalRollupCardSchema
} from '../../../shared/bots/bot-goal-rollup-cards'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

const proposal = lazyZodSchema(() => z.object({ id: z.string(), title: z.string() }))

/** Goal cards that ride on a bot chat status line. */
export const storedBotGoalNotes = {
  goalConfirm: lazyZodSchema(() =>
    z
      .object({
        botId: z.string(),
        suggestionId: z.string(),
        title: z.string(),
        change: z.literal(true).optional()
      })
      .optional()
  ),
  goalSuggested: lazyZodSchema(() =>
    z
      .object({
        botId: z.string(),
        suggestionId: z.string(),
        title: z.string(),
        preview: z.string()
      })
      .optional()
  ),
  goalDigest: lazyZodSchema(() =>
    z
      .object({
        botId: z.string(),
        digestId: z.string(),
        proposals: z.array(proposal),
        handled: z.array(z.string()),
        handledCount: z.number()
      })
      .optional()
  ),
  goalUrgent: lazyZodSchema(() => z.object({ botId: z.string(), proposal }).optional()),
  goalRollup: lazyZodSchema(() => StoredGoalRollupCardSchema.optional()),
  goalPlan: lazyZodSchema(() => GoalPlanCardSchema.optional())
}
