import {
  readRasterImageDimensions,
  type RasterImageDimensions
} from '../../../../shared/file-preview/raster-image-dimensions'

const REMEMBERED_SIZE_LIMIT = 500
// A data: URL holds the picture itself, so it would keep every picture ever shown in memory.
const REMEMBERED_KEY_LENGTH = 2048
const BASE64_IMAGE = /^data:image\/[\w.+-]+;base64,/i
// Base64 lengths (multiples of 4) that hold most headers, then a photo's own metadata.
const HEADER_LENGTHS = [4096, 128 * 1024]

const naturalSizes = new Map<string, RasterImageDimensions>()

/** Keeps the size a picture turned out to have, under its URL or another name that stays the same. */
export function rememberNaturalSize(key: string, size: RasterImageDimensions): void {
  if (key.length > REMEMBERED_KEY_LENGTH) {
    return
  }
  naturalSizes.delete(key)
  naturalSizes.set(key, size)
  if (naturalSizes.size > REMEMBERED_SIZE_LIMIT) {
    const oldest = naturalSizes.keys().next()
    if (!oldest.done) {
      naturalSizes.delete(oldest.value)
    }
  }
}

/** A picture's own size when it is known before the picture is drawn: seen before, or a data: URL. */
export function knownNaturalSize(key: string | undefined): RasterImageDimensions | null {
  return key ? (naturalSizes.get(key) ?? dataUrlSize(key)) : null
}

function dataUrlSize(url: string): RasterImageDimensions | null {
  const start = BASE64_IMAGE.exec(url)?.[0].length
  if (start === undefined) {
    return null
  }
  for (const length of HEADER_LENGTHS) {
    const size = headerSize(url.slice(start, start + length))
    if (size || url.length <= start + length) {
      return size
    }
  }
  return null
}

function headerSize(base64: string): RasterImageDimensions | null {
  try {
    const header = atob(base64)
    // A camera may store a photo on its side and note the turn here, so its header has the wrong shape.
    if (header.startsWith('\u00ff\u00d8') && header.includes('Exif')) {
      return null
    }
    return readRasterImageDimensions(Uint8Array.from(header, (char) => char.charCodeAt(0)))
  } catch {
    // Not base64 after all: the picture's own load event still reports its size.
    return null
  }
}
