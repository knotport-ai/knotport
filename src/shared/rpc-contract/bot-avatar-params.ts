import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { botRolledFaceSeed, isUploadAvatar, MAX_BOT_AVATAR_BYTES } from '../bot-avatar'
import { MAX_AVATAR_DRAWING_LENGTH } from '../avatars/drawing/avatar-drawing-sanitizer'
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
      .max(Math.ceil(MAX_BOT_AVATAR_BYTES / 3) * 4),
    /** The moving drawing `png` is a still of; the host keeps only the shapes it allows. */
    svg: z.string().min(1).max(MAX_AVATAR_DRAWING_LENGTH).optional()
  })
)

/** The agents that draw a bot's picture, by the sign-in this computer already has. */
export const BOT_AVATAR_DRAWERS = ['claude', 'codex', 'antigravity'] as const
export type BotAvatarDrawer = (typeof BOT_AVATAR_DRAWERS)[number]
/** The ones with an image tool of their own, which a still picture needs. */
export const BOT_AVATAR_PAINTERS: readonly BotAvatarDrawer[] = ['codex', 'antigravity']
export const MAX_AVATAR_PROMPT_LENGTH = 600
/** A picture to restyle, already scaled down by the window: base64 of a PNG or JPEG. */
const MAX_AVATAR_REFERENCE_LENGTH = 3 * 1024 * 1024

/** Has `agent` draw a character: `drawing` answers a moving SVG, `picture` one still image. */
export const BotAvatarDraw = lazyZodSchema(() =>
  z
    .object({
      requestId: z.uuid(),
      agent: z.enum(BOT_AVATAR_DRAWERS),
      kind: z.enum(['drawing', 'picture']),
      prompt: z.string().trim().max(MAX_AVATAR_PROMPT_LENGTH),
      reference: z.base64().max(MAX_AVATAR_REFERENCE_LENGTH).optional()
    })
    .refine((value) => value.prompt.length > 0 || value.reference, 'Describe the character')
)

export const BotAvatarDrawCancel = lazyZodSchema(() => z.object({ requestId: z.uuid() }))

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
export type BotAvatarDrawParams = z.infer<typeof BotAvatarDraw>
