import * as z from 'zod'
import { FreeTextInput } from './agent-session-journal-free-text-input-schema'
import { AGENT_JOURNAL_PROMPT_INTENTS } from './agent-session-journal-types'

export const PromptOption = z.object({
  id: z.string(),
  label: z.string(),
  recommended: z.boolean().optional(),
  description: z.string().optional(),
  preview: z.string().optional(),
  intent: z.enum(AGENT_JOURNAL_PROMPT_INTENTS).optional()
})

export const Question = z.object({
  id: z.string(),
  question: z.string(),
  header: z.string().optional(),
  multiSelect: z.boolean(),
  options: z.array(PromptOption),
  freeTextQuestionId: z.string().optional(),
  freeTextInput: FreeTextInput.optional(),
  skippable: z.literal(true).optional()
})
