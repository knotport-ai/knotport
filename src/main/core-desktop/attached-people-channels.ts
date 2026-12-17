import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { CHAT_IPC_CHANNELS as chat } from '../../shared/conversations/chat-view'

export const attachedPeopleChannels = [
  'people:snapshot',
  'people:refresh',
  chat.snapshot,
  chat.refreshBotDirectory,
  chat.open,
  chat.history,
  chat.groupHistory,
  chat.send,
  chat.retry,
  chat.discard,
  chat.markRead,
  chat.createGroup,
  chat.inviteGroupBot
] as const

export const AttachedPeopleRequest = lazyZodSchema(() =>
  z
    .object({
      channel: z.enum(attachedPeopleChannels),
      input: z.unknown().optional()
    })
    .strict()
)
