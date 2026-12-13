import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { botRolledFaceSeed, isUploadAvatar, MAX_BOT_AVATAR_BYTES } from '../bot-avatar'
import { requiredString } from './rpc-param-primitives'

/** null puts back the face drawn from the bot's id; `face:<seed>` rolls another; an upload is set with
 *  bots.avatar.upload. An older Knotport's mascot or emoji, or a malformed seed, is taken as null. */
export const SettableBotAvatar = lazyZodSchema(() =>
  z
    .string()
    .nullable()
    .refine((value) => !isUploadAvatar(value), 'Set an uploaded picture with bots.avatar.upload')
    .transform((value) => (botRolledFaceSeed(value) !== null ? value : null))
)

/** A square PNG, base64, that becomes the bot's picture. */
export const BotAvatarUpload = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    png: z
      .string()
      .min(1)
      .max(Math.ceil(MAX_BOT_AVATAR_BYTES / 3) * 4)
  })
)

export const BotAvatarRead = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id')
  })
)

/** Whether a window should draw the bot's Slack icon for `look` (bots.avatar.slackIcon.wanted). */
export const BotSlackIconWanted = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    look: z.string().min(1).max(120)
  })
)

/** A window's 512 px drawing of the bot's generated face in `look`, for its Slack icon. */
export const BotSlackIconUpload = lazyZodSchema(() =>
  BotSlackIconWanted.extend({ png: BotAvatarUpload.shape.png })
)

export type BotAvatarUploadParams = z.infer<typeof BotAvatarUpload>
