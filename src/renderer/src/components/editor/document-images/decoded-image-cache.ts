import type { PanZoomSize } from '../../../../../shared/document-preview/pan-zoom-view'

/** A picture decoded off screen, so swapping it in paints in the same frame as the rest of a step. */
export type DecodedImage = {
  image: HTMLImageElement
  /** Null for a picture with no size of its own, like an SVG sized only by its viewBox. */
  size: PanZoomSize | null
}

/** The image shown and its two neighbors. A shown frame holds its own picture, so evicting one
 *  only means decoding it again when it is shown next. */
const DECODED_IMAGE_SLOTS = 3

/** A neighbor above this many pixels is fetched but not decoded ahead: the bitmap would be too
 *  large to hold for a step that may never come. Matches the notes' drawing limit. */
export const DECODED_IMAGE_PRELOAD_MAX_PIXELS = 33_000_000

const decodedImages = new Map<string, DecodedImage>()
const decoding = new Map<string, Promise<DecodedImage | null>>()

/** The decoded picture for `src`, when one is held. Reads only, so it is safe during render. */
export function peekDecodedImage(src: string): DecodedImage | undefined {
  return decodedImages.get(src)
}

function remember(src: string, decoded: DecodedImage): void {
  decodedImages.delete(src)
  decodedImages.set(src, decoded)
  for (const oldest of decodedImages.keys()) {
    if (decodedImages.size <= DECODED_IMAGE_SLOTS) {
      break
    }
    decodedImages.delete(oldest)
  }
}

/** Whether the image finished loading as a picture with a size of its own. */
function loadedWithSize(image: HTMLImageElement): Promise<boolean> {
  if (image.complete) {
    return Promise.resolve(image.naturalWidth > 0)
  }
  return new Promise((resolve) => {
    image.addEventListener('load', () => resolve(image.naturalWidth > 0), { once: true })
    image.addEventListener('error', () => resolve(false), { once: true })
  })
}

/** Reads and decodes `src` off screen; null when it is not a picture this page can show. */
export function decodeImage(src: string): Promise<DecodedImage | null> {
  const held = decodedImages.get(src)
  if (held) {
    remember(src, held)
    return Promise.resolve(held)
  }
  const running = decoding.get(src)
  if (running) {
    return running
  }
  const image = new Image()
  image.decoding = 'async'
  image.src = src
  const decoded = image
    .decode()
    .then(
      () => true,
      // Some pictures paint without decoding up front (an SVG with no size): judge those by the load.
      () => loadedWithSize(image)
    )
    .then((ok) => {
      if (!ok) {
        return null
      }
      const size =
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null
      const result = { image, size }
      remember(src, result)
      return result
    })
    .finally(() => {
      if (decoding.get(src) === decoded) {
        decoding.delete(src)
      }
    })
  decoding.set(src, decoded)
  return decoded
}

/** Decodes a neighbor ahead, so stepping to it swaps in at once. A picture over the pixel limit
 *  is only fetched (its bytes cached), and decodes when it is shown. */
export async function preloadDecodedImage(src: string): Promise<void> {
  if (decodedImages.has(src) || decoding.has(src)) {
    return
  }
  const probe = new Image()
  probe.src = src
  if (!(await loadedWithSize(probe))) {
    return
  }
  if (probe.naturalWidth * probe.naturalHeight > DECODED_IMAGE_PRELOAD_MAX_PIXELS) {
    return
  }
  await decodeImage(src)
}

/** Drops every held picture; tests start from an empty cache. */
export function clearDecodedImages(): void {
  decodedImages.clear()
  decoding.clear()
}
