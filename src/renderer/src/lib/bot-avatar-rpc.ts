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

/** A square 512 px PNG (base64) becomes the bot's picture, kept in its home. */
export async function uploadBotAvatar(ref: BotRef, png: string): Promise<Bot> {
  const { bot } = await callBotRpc<{ bot: Bot }>(ref, 'bots.avatar.upload', {
    botId: ref.id,
    png: overPairedConnection(ref) ? await pairedHostAvatarPng(png) : png
  })
  return stampBotHost(ref.hostId, bot)
}

/** The uploaded picture as base64 PNG, or null when the bot has none. */
export async function readBotAvatarPng(bot: BotRef): Promise<string | null> {
  const { png } = await callBotRpc<{ png: string | null }>(bot, 'bots.avatar.read', {
    botId: bot.id
  })
  return png
}
