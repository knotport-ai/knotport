import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const EGRESS_DOMAIN_ALLOW_SCOPES = ['once', 'bot', 'global'] as const

export const SecurityEgressStatusParams = lazyZodSchema(() => z.object({}))

export const SecurityEgressAllowDomainParams = lazyZodSchema(() =>
  z.object({
    domain: z.string().trim().min(1).max(255),
    scope: z.enum(EGRESS_DOMAIN_ALLOW_SCOPES).default('once'),
    botId: z.string().trim().min(1).max(128).optional()
  })
)

export const SecurityEgressDenyDomainParams = lazyZodSchema(() =>
  z.object({
    eventId: z.string().trim().min(1).max(128).optional(),
    domain: z.string().trim().min(1).max(255).optional()
  })
)
