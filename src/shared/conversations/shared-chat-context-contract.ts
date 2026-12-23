// The server's word on whose turn a claimed run is and what of the chat it may read, as version 1 of the
// shared-chat context contract states it. Servers before the contract send none, and a version this
// computer does not know says nothing it can rely on: both leave the frozen identity and what this
// computer knows of the chat to decide, as before the contract.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { AgentRunFrozenIdentity } from './agent-run-wire'

export const SHARED_CHAT_CONTEXT_CONTRACT_VERSION = 1

const SharedChatContextContractWire = lazyZodSchema(() =>
  z.object({
    version: z.literal(SHARED_CHAT_CONTEXT_CONTRACT_VERSION),
    conversation_id: z.string(),
    bot_id: z.string(),
    /** Who is asking now. One chat has one memory, but each turn has the rights of its own requester. */
    requester: z.object({
      account_id: z.string(),
      is_owner: z.boolean(),
      /** False once they left, were removed, or may no longer ask this bot. */
      authorized: z.boolean()
    }),
    /** The first message they may see; absent when they may see all of it. */
    visible_from_sequence: z.number().int().min(0).nullable().optional()
  })
)
export type SharedChatContextContract = z.infer<typeof SharedChatContextContractWire>

export type SharedChatTurnContext =
  | { source: 'contract'; authorized: boolean; visibleFromSequence: number }
  | { source: 'local' }

/** The contract names another chat, bot or person than the identity the run was frozen with. */
export class SharedChatContextMismatchError extends Error {
  constructor() {
    super('The shared chat context does not match the run it came with.')
    this.name = 'SharedChatContextMismatchError'
  }
}

export function readSharedChatTurnContext(
  raw: unknown,
  identity: Pick<
    AgentRunFrozenIdentity,
    'conversation_id' | 'bot_id' | 'requester_account_id' | 'is_owner_request'
  >
): SharedChatTurnContext {
  const parsed = SharedChatContextContractWire.safeParse(raw)
  if (!parsed.success) {
    return { source: 'local' }
  }
  const { conversation_id, bot_id, requester, visible_from_sequence } = parsed.data
  if (
    conversation_id !== identity.conversation_id ||
    bot_id !== identity.bot_id ||
    requester.account_id !== identity.requester_account_id ||
    requester.is_owner !== identity.is_owner_request
  ) {
    throw new SharedChatContextMismatchError()
  }
  return {
    source: 'contract',
    authorized: requester.authorized,
    visibleFromSequence: visible_from_sequence ?? 0
  }
}
