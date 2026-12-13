import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const CollaborationBotOutputProposeParams = lazyZodSchema(() =>
  z.object({
    path: z.string().trim().min(1).max(4_096),
    spaceId: z.uuid().optional(),
    name: z.string().trim().min(1).max(255).optional(),
    note: z.string().trim().max(500).optional(),
    callerSessionId: z.string().trim().min(1).max(256).optional()
  })
)

export const CollaborationBotOutputStatusParams = lazyZodSchema(() =>
  z.object({ proposalId: z.uuid() })
)
