// A bot's picture: an image uploaded to its home, else a generated face: the one rolled for it (`face:<seed>`),
// or, with none rolled, the one drawn from its id. Any other stored value (an older Knotport's mascot or
// emoji) reads as no picture.
import { readPngDimensions } from './file-preview/raster-image-dimensions'

/** An upload, stored as this file in the bot's home. */
export const BOT_AVATAR_FILE = 'avatar.png'
/** The moving drawing an upload was made from, beside it. Apps that don't know drawings show the PNG. */
export const BOT_AVATAR_DRAWING_FILE = 'avatar-drawing.json'
/** Uploads are cropped square to this size: Slack's app icons take 512 to 2000 px. */
export const BOT_AVATAR_SIZE = 512
export const MAX_BOT_AVATAR_SIZE = 2000
export const MAX_BOT_AVATAR_BYTES = 2 * 1024 * 1024

/** A square PNG of 512 to 2000 px and at most 2 MB: what an upload must be. */
export function isBotAvatarImage(png: Uint8Array): boolean {
  const size = readPngDimensions(png)
  return (
    size !== null &&
    size.width === size.height &&
    size.width >= BOT_AVATAR_SIZE &&
    size.width <= MAX_BOT_AVATAR_SIZE &&
    png.byteLength <= MAX_BOT_AVATAR_BYTES
  )
}

/** What a pasted or dropped picture may be before it is cropped: SVG is never read. */
export const BOT_AVATAR_SOURCE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif'
])
export const MAX_BOT_AVATAR_SOURCE_BYTES = 10 * 1024 * 1024
/** Smaller than this on the short side looks blurry once scaled to 512 px. */
export const MIN_BOT_AVATAR_SOURCE_SIDE = 128

const UPLOAD_PREFIX = 'upload:'

export function uploadAvatar(version: string): string {
  return `${UPLOAD_PREFIX}${version}`
}

export function isUploadAvatar(value: string | null): boolean {
  return value?.startsWith(UPLOAD_PREFIX) === true && value.length > UPLOAD_PREFIX.length
}

/** The upload's version, which names its bytes so a new one is never shown from an old cache; null when
 *  the bot shows its generated face. */
export function botUploadVersion(value: string | null): string | null {
  return value && isUploadAvatar(value) ? value.slice(UPLOAD_PREFIX.length) : null
}

const FACE_PREFIX = 'face:'
// Letters and digits only, so a seed is safe in a file name (the Slack icon's) and in a URL.
const FACE_SEED = /^[A-Za-z0-9]{6,32}$/
const FACE_SEED_LENGTH = 12
const SEED_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

export function faceAvatar(seed: string): string {
  return `${FACE_PREFIX}${seed}`
}

export function isFaceSeed(seed: string): boolean {
  return FACE_SEED.test(seed)
}

/** The seed of a rolled face; null for any other value, a malformed seed included. */
export function botRolledFaceSeed(value: string | null): string | null {
  const seed = value?.startsWith(FACE_PREFIX) ? value.slice(FACE_PREFIX.length) : null
  return seed !== null && isFaceSeed(seed) ? seed : null
}

export function isFaceAvatar(value: string | null): boolean {
  return botRolledFaceSeed(value) !== null
}

/** What the bot's generated face is drawn from: its rolled seed, else its id. */
export function botFaceSeed(bot: { id: string; avatar: string | null }): string {
  return botRolledFaceSeed(bot.avatar) ?? bot.id
}

/** A seed for a new face, never `current`. `random` is in [0, 1). */
export function rollFaceSeed(current: string | null, random: () => number = Math.random): string {
  for (;;) {
    let seed = ''
    for (let at = 0; at < FACE_SEED_LENGTH; at++) {
      seed += SEED_CHARS[Math.floor(random() * SEED_CHARS.length)]
    }
    if (seed !== current) {
      return seed
    }
  }
}
