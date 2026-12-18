import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema } from './people'
import { BotIdSchema } from './chat-view'
import { DELEGATION_EVENT_KINDS, DELEGATION_STATES } from './delegation-state'

export const DELEGATION_MAX_SUBJECT_CHARS = 240
export const DELEGATION_MAX_DETAILS_BYTES = 32 * 1024
export const DELEGATION_MAX_TEXT_FIELD_BYTES = 32 * 1024
export const DELEGATION_MAX_REASON_BYTES = 2 * 1024
export const DELEGATION_MAX_ATTACHMENTS = 32

export const DelegationParticipantKindWire = lazyZodSchema(() => z.enum(['person', 'bot']))
export const DelegationPurposeWire = lazyZodSchema(() => z.enum(['handoff', 'question']))
export const DelegationStateWire = lazyZodSchema(() => z.enum(DELEGATION_STATES))
export const DelegationResumeStateWire = lazyZodSchema(() => z.enum(['requested', 'accepted']))
export const DelegationEventKindWire = lazyZodSchema(() => z.enum(DELEGATION_EVENT_KINDS))

export const DelegationSenderInputWire = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('person') }),
    z.object({ kind: z.literal('bot'), bot_id: BotIdSchema })
  ])
)
export type DelegationSenderInput = z.infer<typeof DelegationSenderInputWire>

export const DelegationTargetInputWire = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('person'), account_id: AccountIdSchema }),
    z.object({ kind: z.literal('bot'), bot_id: BotIdSchema })
  ])
)
export type DelegationTargetInput = z.infer<typeof DelegationTargetInputWire>
