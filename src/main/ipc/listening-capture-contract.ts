import type { createIntentLoop } from '../speech/listening/intent-loop'
import { recordAllSource, type ListeningStage } from '../../shared/speech/listening'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import type { startTranscript } from '../speech/listening/transcript'
import type { ListeningBotContext } from '../speech/listening/bot-context'
import type { ListeningPipeline } from '../speech/listening/pipeline'

export const bundle = lazyZodSchema(() => z.string().regex(/^[\w.-]{1,255}$/))
export const startSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(256),
    run: z.string().startsWith('listening-').max(128),
    bundle: z.union([bundle, z.literal(recordAllSource)]),
    mic: z.boolean(),
    generation: z.number().int(),
    provisional: z.boolean().optional(),
    ai: z.string().max(256).nullable()
  })
)
export type Lease = {
  id: string
  run: string
  ai: string | null
  stage?: ListeningStage
  loop?: ReturnType<typeof createIntentLoop>
  begin: () => void
  revoke: () => void
  host?: ListeningBotContext
  paused: boolean
  transcript?: Awaited<ReturnType<typeof startTranscript>>
  pipeline: ListeningPipeline
  dispose: () => void
}
