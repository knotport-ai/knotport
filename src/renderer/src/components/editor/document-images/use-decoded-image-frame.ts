import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { PanZoomSize } from '../../../../../shared/document-preview/pan-zoom-view'
import {
  decodeImage,
  peekDecodedImage,
  preloadDecodedImage,
  type DecodedImage
} from './decoded-image-cache'

/** What a viewer shows for one image: the picture, its size, and everything that must change with
 *  it in the same commit (title, position), so a step never paints a mix of two images. */
export type ImageFrame<Meta> = {
  /** Which image this is: a step to another one starts fitted. */
  key: string
  /** The decoded picture; null while it has no source past the grace time, or after it failed. */
  src: string | null
  image: HTMLImageElement | null
  size: PanZoomSize | null
  /** Its source would not load or decode, or it has no size to lay out. */
  failed: boolean
  meta: Meta
}

/** How long a step may keep the previous picture while the next one loads, before the fallback
 *  (a name chip or "Loading image…") shows in its place. Short enough to read as a response. */
export const IMAGE_FRAME_GRACE_MS = 250

/** Double-buffered image frames: the shown frame stays until the requested image is decoded, then
 *  the image and its `meta` swap in one commit. A picture decoded ahead (a neighbor) swaps in the
 *  same render it is asked for. A decode that a later request overtook is dropped. */
export function useDecodedImageFrame<Meta>({
  key,
  src,
  size,
  meta,
  failed = false,
  active = true
}: {
  key: string
  src: string | null | undefined
  /** Lays the picture out at this size instead of its own (an SVG sized only by its viewBox). */
  size?: PanZoomSize | null
  meta: Meta
  /** The caller knows this image has no source to wait for: its fallback shows at once. */
  failed?: boolean
  /** False while the viewer is closed: frames are dropped, so reopening never shows a stale one. */
  active?: boolean
}): { frame: ImageFrame<Meta> | null; settled: boolean } {
  const [shown, setShown] = useState<ImageFrame<Meta> | null>(null)
  // The image whose grace ran out with nothing to show: its fallback takes the frame.
  const [lateKey, setLateKey] = useState<string | null>(null)
  const request = active && src ? src : null
  if (!active && (shown !== null || lateKey !== null)) {
    setShown(null)
    setLateKey(null)
  }
  const ready = request ? peekDecodedImage(request) : undefined
  if (ready && (shown?.key !== key || shown.src !== request)) {
    setShown({ key, src: request, image: ready.image, size: ready.size, failed: false, meta })
  }

  const commitDecoded = useEffectEvent((decodedSrc: string, decoded: DecodedImage | null) => {
    setShown({
      key,
      src: decoded ? decodedSrc : null,
      image: decoded?.image ?? null,
      size: decoded?.size ?? null,
      failed: !decoded,
      meta
    })
  })
  useEffect(() => {
    if (!request || peekDecodedImage(request)) {
      return
    }
    let live = true
    void decodeImage(request).then((decoded) => {
      if (live) {
        commitDecoded(request, decoded)
      }
    })
    return () => {
      live = false
    }
  }, [key, request])

  const current = shown?.key === key
  const waiting = active && !current && !failed
  useEffect(() => {
    if (!waiting) {
      return
    }
    const timer = window.setTimeout(() => setLateKey(key), IMAGE_FRAME_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [key, waiting])

  if (!active) {
    return { frame: null, settled: false }
  }
  if (current) {
    const frameSize = size ?? shown.size
    const usable = shown.image !== null && frameSize !== null
    return {
      frame: {
        ...shown,
        src: usable ? shown.src : null,
        image: usable ? shown.image : null,
        size: usable ? frameSize : null,
        failed: shown.failed || (shown.image !== null && frameSize === null),
        meta
      },
      settled: true
    }
  }
  if (failed || lateKey === key) {
    return {
      frame: { key, src: null, image: null, size: null, failed, meta },
      settled: true
    }
  }
  return { frame: shown, settled: false }
}

/** One image a viewer can step to, read and decoded ahead of the step. */
export type ImagePreload = {
  /** The image's identity: the same key keeps its lease and its read across renders. */
  key: string
  /** The displayable URL. A local image is read into the shared blob cache first. */
  resolve: () => Promise<string | null | undefined> | string | null | undefined
  /** Pins a local image's cached bytes while it waits, so pruning cannot revoke its URL. */
  lease?: () => (() => void) | undefined
}

/** Keeps the shown image and its neighbors read and decoded, so a step swaps in at once. New
 *  leases are taken before old ones are let go: releasing first could prune the image being
 *  stepped to. Everything is released when the viewer closes or unmounts. */
export function useAdjacentImagePreload(
  targets: readonly (ImagePreload | null | undefined)[]
): void {
  const held = useRef(new Map<string, () => void>())
  const mounted = useRef(true)
  const signature = targets.map((target) => target?.key ?? '').join('\0')
  const sync = useEffectEvent(() => {
    const next = new Map<string, () => void>()
    for (const target of targets) {
      if (!target || next.has(target.key)) {
        continue
      }
      const kept = held.current.get(target.key)
      if (kept) {
        next.set(target.key, kept)
        held.current.delete(target.key)
        continue
      }
      next.set(target.key, target.lease?.() ?? (() => {}))
      void Promise.resolve()
        .then(() => target.resolve())
        .then((src) =>
          src && mounted.current && held.current.has(target.key)
            ? preloadDecodedImage(src)
            : undefined
        )
        .catch(() => {})
    }
    for (const release of held.current.values()) {
      release()
    }
    held.current = next
  })
  useLayoutEffect(() => sync(), [signature])
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      for (const release of held.current.values()) {
        release()
      }
      held.current = new Map()
    }
  }, [])
}
