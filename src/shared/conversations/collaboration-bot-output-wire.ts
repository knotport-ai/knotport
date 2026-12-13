// Bot outputs a group bot proposed for a shared space, held on the bot owner's host until approval.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { local } from './collaboration-wire-route'
import { Id } from './collaboration-wire-models'

export const BotOutputProposalWire = lazyZodSchema(() =>
  z.object({
    proposalId: Id,
    spaceId: Id,
    spaceTitle: z.string(),
    botId: z.string(),
    botName: z.string(),
    name: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    mediaType: z.string(),
    note: z.string().nullable(),
    createdAt: z.string(),
    state: z.enum(['pending', 'publishing', 'published', 'declined', 'failed']),
    error: z.string().nullable(),
    revision: z.number().int().positive().nullable()
  })
)
export type BotOutputProposal = z.infer<typeof BotOutputProposalWire>

export function collaborationBotOutputRoutes() {
  const proposal = z.strictObject({ proposalId: Id })
  return {
    'botOutputs.list': local(
      z.strictObject({ spaceId: Id.optional() }),
      z.object({ items: z.array(BotOutputProposalWire) })
    ),
    'botOutputs.approve': local(proposal, BotOutputProposalWire),
    'botOutputs.decline': local(proposal, BotOutputProposalWire),
    'botOutputs.review': local(proposal, z.object({ opened: z.boolean(), saved: z.boolean() }))
  }
}
