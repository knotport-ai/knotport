import type { z } from 'zod'
import type { BotGroup, BotGroupDeleteThread } from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { BotGroupRuntime } from './bot-group-runtime'
import { publishMembershipRevocation } from './bot-group-membership-revocation'
import { closeMemberChat } from './bot-mail-chat'

/** Removes one non-main thread from the group, clears its messages, and closes its member sessions. */
export function deleteBotGroupThread(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupDeleteThread>
): Promise<BotGroup> {
  if (!input.threadId || input.threadId === input.groupId) {
    return Promise.reject(new Error('Cannot delete the main room.'))
  }
  return runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const previous = groups.store.get(input.groupId)
    const thread = previous.threads?.find((entry) => entry.id === input.threadId)
    if (!thread) {
      throw new Error('This thread is no longer in the group.')
    }
    const remainingThreads = previous.threads?.filter((entry) => entry.id !== input.threadId)
    const group: BotGroup = {
      ...previous,
      threads: remainingThreads && remainingThreads.length > 0 ? remainingThreads : undefined
    }
    groups.store.deleteThread(input.groupId, input.threadId, group)
    publishMembershipRevocation(thread.members)
    groups.changed()
    await Promise.allSettled(
      thread.members.map((member) => closeMemberChat(groups.runtime, member))
    )
    return group
  })
}
