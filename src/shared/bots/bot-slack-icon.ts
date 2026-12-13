// A bot's generated face reaches Slack as a 512 px PNG a window draws, kept in the bot's host's app data
// under a name that says which drawing it is, so a stale one is never sent once the face is drawn anew.
// An upload goes as itself.
import { AVATAR_RENDERER_VERSION } from '../avatars/avatar-renderer-version'
import { botRolledFaceSeed, isUploadAvatar } from '../bot-avatar'
import type { Bot } from '../bot-types'

// Bump when the drawing changes while the renderer does not.
const SLACK_ICON_VERSION = 'v2'
const FACE_LOOK = `${SLACK_ICON_VERSION}-face-${AVATAR_RENDERER_VERSION.replace(/[^A-Za-z0-9]+/g, '-')}`
const SLACK_ICON_FILE = /^v\d+(?:-[A-Za-z0-9]+)+\.png$/

/** The drawing a window makes for the bot, as a file-name-safe key; null when it shows an upload. */
export function botSlackIconLook(bot: Pick<Bot, 'avatar'>): string | null {
  if (isUploadAvatar(bot.avatar)) {
    return null
  }
  const seed = botRolledFaceSeed(bot.avatar)
  return seed ? `${FACE_LOOK}-${seed}` : FACE_LOOK
}

export function botSlackIconFile(look: string): string {
  return `${look}.png`
}

/** A drawn icon's file name, as Knotport writes them; anything else in the folder is left alone. */
export function isBotSlackIconFile(name: string): boolean {
  return SLACK_ICON_FILE.test(name)
}
