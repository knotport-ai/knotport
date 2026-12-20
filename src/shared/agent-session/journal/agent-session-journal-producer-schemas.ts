import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
/** Keep producerKind open so newer producer types remain readable across the wire. */
export const AgentJournalProducerLinkageFields = {
  // Empty IDs count as present and would permanently hide a parent's own row from parent-scoped readers.
  agentId: lazyZodSchema(() => z.string().min(1).optional()),
  parentAgentId: lazyZodSchema(() => z.string().min(1).optional()),
  providerParentRef: lazyZodSchema(() => z.string().min(1).optional()),
  producerKind: lazyZodSchema(() => z.string().min(1).optional()),
  attempt: lazyZodSchema(() => z.number().int().optional())
} as const

/** Preserve unknown scope kinds from newer hosts without claiming a turn boundary or rejecting their content. */
export const AgentJournalTurnScopeSchema = lazyZodSchema(() =>
  z.object({
    kind: z.string().min(1),
    turnItemId: z.string().min(1).optional()
  })
)
