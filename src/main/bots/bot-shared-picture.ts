// What people in a bot's groups see of its picture. The bot's saved picture stays the one source: this
// only derives from it. A shipped drawing is shared by name; any other picture the owner uploaded or the
// studio drew, as a small PNG copy of it.
import { createHash } from 'node:crypto'
import { AVATAR_PRESET_DIGESTS } from '../../shared/avatars/drawing/avatar-preset-reference'
import { isUploadAvatar } from '../../shared/bot-avatar'
import type { Bot } from '../../shared/bot-types'

export type SharedBotPicture =
  | { kind: 'drawing'; name: string }
  /** The copy as a PNG data URL, and the SHA-256 of that text, which names it to the server. */
  | { kind: 'picture'; dataUrl: string; digest: string }

export type SharedPictureReaders = {
  /** The saved drawing of the bot's current upload; null when it has none. */
  readDrawing: (botId: string) => Promise<string | null>
  /** The bot's saved picture as a PNG; null when it has none. */
  readImage?: (botId: string) => Promise<Uint8Array | null>
  /** Re-encodes as a PNG fitting `maxEdge`; null if undecodable. Absent where nothing can encode. */
  encodePng?: (bytes: Uint8Array, maxEdge: number) => Uint8Array | null
}

/** The edges a copy is tried at, largest first; the first whose data URL fits is shared. */
const SHARED_PICTURE_EDGES = [128, 96, 64] as const
/** The largest copy shared, counted as its data URL: well inside what the directory takes. */
export const SHARED_PICTURE_MAX_DATA_URL_BYTES = 48 * 1024
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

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
  const name = PRESET_BY_DIGEST.get(sha256(savedDrawing))
  return name ? { kind: 'drawing', name } : null
}

/** The small copy of a saved picture that is shared; null when it can't be decoded or made small
 *  enough, and the bot shows its face. */
export function sharedPictureCopy(
  png: Uint8Array,
  encodePng: NonNullable<SharedPictureReaders['encodePng']>
): SharedBotPicture | null {
  for (const edge of SHARED_PICTURE_EDGES) {
    const small = encodePng(png, edge)
    if (!small) {
      return null
    }
    const dataUrl = PNG_DATA_URL_PREFIX + Buffer.from(small).toString('base64')
    if (dataUrl.length <= SHARED_PICTURE_MAX_DATA_URL_BYTES) {
      return { kind: 'picture', dataUrl, digest: sha256(dataUrl) }
    }
  }
  return null
}

type PictureBot = Pick<Bot, 'id' | 'avatar'>

/**
 * Reads what each bot shares. An upload's version names its bytes, so each one is read and copied
 * once; one that can't be read shares nothing this time and is read again on the next pass.
 */
export function createSharedBotPictures(
  readers: SharedPictureReaders
): (bots: readonly PictureBot[]) => Promise<ReadonlyMap<string, SharedBotPicture>> {
  const known = new Map<string, SharedBotPicture | null>()
  // Undefined when the home can't be read now.
  const read = async (botId: string): Promise<SharedBotPicture | null | undefined> => {
    const drawing = await readers.readDrawing(botId).catch(() => undefined)
    const shipped = drawing === undefined ? undefined : sharedPictureOfDrawing(drawing)
    if (shipped !== null) {
      return shipped
    }
    const { readImage, encodePng } = readers
    if (!readImage || !encodePng) {
      return null
    }
    const png = await readImage(botId).catch(() => undefined)
    try {
      return png ? sharedPictureCopy(png, encodePng) : png
    } catch {
      return null
    }
  }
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
          const picture = await read(bot.id)
          if (picture === undefined) {
            return
          }
          known.set(key, picture)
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
