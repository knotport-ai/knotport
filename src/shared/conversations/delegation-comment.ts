// What the people of a chat write about one delegation or discussion, under its own item.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const DELEGATION_COMMENT_MAX_CHARS = 32_768

export const DelegationCommentWire = lazyZodSchema(() =>
  z.object({
    comment_id: z.string(),
    actor_account_id: z.string(),
    body: z.string(),
    /** Whether the bots of an open discussion get it as guidance. */
    steers: z.boolean().default(false),
    created_at: z.string()
  })
)

export type DelegationCommentView = {
  id: string
  accountId: string
  text: string
  steers: boolean
  createdAt: string
}

export function delegationCommentsOf(
  comments: readonly z.infer<typeof DelegationCommentWire>[] | null | undefined
): DelegationCommentView[] {
  return (comments ?? []).map((comment) => ({
    id: comment.comment_id,
    accountId: comment.actor_account_id,
    text: comment.body,
    steers: comment.steers,
    createdAt: comment.created_at
  }))
}
