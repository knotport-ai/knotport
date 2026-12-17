import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ChatGroupList = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1).optional(),
    callerSessionId: z.string().min(1).optional()
  })
)

export const ChatGroupWrite = lazyZodSchema(() => {
  const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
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
      z.object({ action: z.literal('undo') })
    ])
  })
})
export type ChatGroupEdit = z.infer<typeof ChatGroupWrite>['change']
