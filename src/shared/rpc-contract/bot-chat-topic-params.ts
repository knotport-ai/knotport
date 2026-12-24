import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  BOT_CHAT_AUTO_ARCHIVE_BATCH,
  BOT_CHAT_AUTO_ARCHIVE_MIN_IDLE_MS
} from '../bots/bot-chat-auto-archive-days'

/** A year: past any idle choice Settings offers. */
const MAX_IDLE_MS = 366 * 24 * 60 * 60 * 1000

/** Maximum chats archived or restored in a single group archive call. */
export const BOT_CHAT_ARCHIVE_GROUP_MAX = 500

/** Most chats one group archive or restore names: as many as the archive keeps
 *  (`BOT_CHAT_ARCHIVES_MAX`), so a group of any size archives in one atomic write. */
export const BOT_CHAT_GROUP_ARCHIVE_MAX = 5000

const topicId = () => z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)

export const ChatGroupStart = lazyZodSchema(() =>
  z.object({ botId: z.string().min(1), topicGroupId: topicId().nullable() })
)

export const ChatGroupList = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1).optional(),
    callerSessionId: z.string().min(1).optional()
  })
)

export const ChatGroupWrite = lazyZodSchema(() => {
  const id = topicId()
  const name = z.string().trim().min(1).max(80)
  const chatId = z.string().trim().min(1)
  return ChatGroupList.extend({
    manual: z.boolean().optional(),
    force: z.boolean().optional(),
    change: z.discriminatedUnion('action', [
      z.object({ action: z.literal('create'), name }),
      z.object({ action: z.literal('rename'), id, name }),
      z.object({ action: z.literal('delete'), id }),
      z.object({ action: z.literal('reorder'), ids: z.array(id).min(1) }),
      z.object({ action: z.literal('assign'), chatId, groupId: id }),
      z.object({ action: z.literal('ungroup'), chatId }),
      z.object({
        action: z.literal('apply'),
        groups: z.array(z.object({ id, name })).default([]),
        assignments: z.array(z.object({ chatId, groupId: id.nullable() }))
      }),
      z.object({ action: z.literal('view'), mode: z.enum(['time', 'topic']) }),
      z.object({ action: z.literal('collapse'), id, collapsed: z.boolean() }),
      z.object({ action: z.literal('undo') }),
      // The viewer's own notification choice for this bot. Never an agent's.
      z.object({ action: z.literal('mute'), muted: z.boolean() }),
      // The owner's own archive: History › Archived. Never an agent's (see `bots.chats.group.write`).
      z.object({ action: z.literal('archive'), chatId }),
      z.object({ action: z.literal('unarchive'), chatId }),
      z.object({
        action: z.literal('archiveMany'),
        chatIds: z.array(chatId).min(1).max(BOT_CHAT_ARCHIVE_GROUP_MAX)
      }),
      z.object({
        action: z.literal('unarchiveMany'),
        chatIds: z.array(chatId).min(1).max(BOT_CHAT_ARCHIVE_GROUP_MAX)
      }),
      // The group itself with the chats in it, in one write: `id` null is Ungrouped, which has no
      // state of its own. `keep` names members that stay in the sidebar (pinned or busy).
      z.object({
        action: z.literal('archiveGroup'),
        id: id.nullable(),
        chatIds: z.array(chatId).max(BOT_CHAT_GROUP_ARCHIVE_MAX),
        keep: z.array(chatId).max(BOT_CHAT_GROUP_ARCHIVE_MAX).default([])
      }),
      // Without `chatIds`, every archived chat in the group comes back with it; with them (an Undo),
      // exactly those.
      z.object({
        action: z.literal('unarchiveGroup'),
        id: id.nullable(),
        chatIds: z.array(chatId).max(BOT_CHAT_GROUP_ARCHIVE_MAX).optional()
      }),
      // Each chat with the last activity its client saw; the host refuses any that changed since.
      z.object({
        action: z.literal('autoArchive'),
        idleMs: z.number().int().min(BOT_CHAT_AUTO_ARCHIVE_MIN_IDLE_MS).max(MAX_IDLE_MS),
        chats: z
          .array(z.object({ chatId, activeAt: z.number().nonnegative() }))
          .min(1)
          .max(BOT_CHAT_AUTO_ARCHIVE_BATCH)
      })
    ])
  })
})
export type ChatGroupEdit = z.infer<typeof ChatGroupWrite>['change']
