import type { Bot } from '../../../shared/bot-types'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { pairedHostAvatarPng } from '@/components/bots/bot-avatar-upload'
import { type BotRef, botTarget, callBotRpc } from './bot-hosts'
import { stampBotHost } from './bot-catalog-snapshot'

// A paired server closes the connection on a request over its frame limit. Only the desktop's own
// runtime is reached in-process; Knotport Web's 'local' host is the server it is paired with.
function overPairedConnection(ref: BotRef): boolean {
  return botTarget(ref).kind !== 'local' || isWebClientLocation()
}

/** A bot's picture: a square 512 px PNG (base64), and the moving drawing it is a still of, if any. */
export type BotAvatarImage = { png: string; svg?: string }

/** `image` becomes the bot's picture, kept in its home. A host that knows no drawings keeps the PNG. */
export async function uploadBotAvatar(ref: BotRef, { png, svg }: BotAvatarImage): Promise<Bot> {
  const { bot } = await callBotRpc<{ bot: Bot }>(ref, 'bots.avatar.upload', {
    botId: ref.id,
    png: overPairedConnection(ref) ? await pairedHostAvatarPng(png) : png,
    ...(svg ? { svg } : {})
  })
  return stampBotHost(ref.hostId, bot)
}

/** The uploaded picture, or null when the bot has none; an older host answers no `svg`. */
export async function readBotAvatarImage(bot: BotRef): Promise<BotAvatarImage | null> {
  const { png, svg } = await callBotRpc<{ png: string | null; svg?: string | null }>(
    bot,
    'bots.avatar.read',
    { botId: bot.id }
  )
  return png ? { png, ...(svg ? { svg } : {}) } : null
}
