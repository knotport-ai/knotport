// What people in a bot's groups see of its picture. The bot's saved picture stays the one source: this
// only names it. A shipped drawing is shared by name. A picture the owner uploaded or the studio drew
// stays on this computer, and teammates see the bot's generated face.
import { createHash } from 'node:crypto'
import { AVATAR_PRESET_DIGESTS } from '../../shared/avatars/drawing/avatar-preset-reference'
import { isUploadAvatar } from '../../shared/bot-avatar'
import type { Bot } from '../../shared/bot-types'

export type SharedBotPicture = { kind: 'drawing'; name: string }

const PRESET_BY_DIGEST: ReadonlyMap<string, string> = new Map(
  Object.entries(AVATAR_PRESET_DIGESTS).flatMap(([name, digests]) =>
    digests.map((digest) => [digest, name] as const)
  )
)

/** The shipped drawing a saved one is; null for any other drawing, or none. */
export function sharedPictureOfDrawing(savedDrawing: string | null): SharedBotPicture | null {
  if (!savedDrawing) {
    return null
  }
  const name = PRESET_BY_DIGEST.get(createHash('sha256').update(savedDrawing).digest('hex'))
  return name ? { kind: 'drawing', name } : null
}

type PictureBot = Pick<Bot, 'id' | 'avatar'>

/**
 * Reads what each bot shares, from `readDrawing` (the saved drawing of the bot's current upload).
 * An upload's version names its bytes, so each one is read once.
 */
export function createSharedBotPictures(
  readDrawing: (botId: string) => Promise<string | null>
): (bots: readonly PictureBot[]) => Promise<ReadonlyMap<string, SharedBotPicture>> {
  const known = new Map<string, SharedBotPicture | null>()
  return async (bots) => {
    const uploads = bots.filter((bot) => isUploadAvatar(bot.avatar))
    const keys = new Set(uploads.map((bot) => `${bot.id}\n${bot.avatar}`))
    for (const key of known.keys()) {
      if (!keys.has(key)) {
        known.delete(key)
      }
    }
    const pictures = new Map<string, SharedBotPicture>()
    await Promise.all(
      uploads.map(async (bot) => {
        const key = `${bot.id}\n${bot.avatar}`
        if (!known.has(key)) {
          // An unreadable home shares nothing this time and is read again on the next pass.
          const drawing = await readDrawing(bot.id).catch(() => undefined)
          if (drawing === undefined) {
            return
          }
          known.set(key, sharedPictureOfDrawing(drawing))
        }
        const picture = known.get(key)
        if (picture) {
          pictures.set(bot.id, picture)
        }
      })
    )
    return pictures
  }
}

/** A picture that can't be read never holds up routing: the bot registers with its face. */
export async function readSharedPictures<T extends PictureBot>(
  read: ((bots: readonly T[]) => Promise<ReadonlyMap<string, SharedBotPicture>>) | undefined,
  bots: readonly T[]
): Promise<ReadonlyMap<string, SharedBotPicture> | undefined> {
  try {
    return await read?.(bots)
  } catch (error) {
    console.warn('[bot-directory-sync] could not read shared bot pictures:', error)
    return undefined
  }
}
