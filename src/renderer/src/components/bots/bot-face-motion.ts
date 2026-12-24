// A moving face as an animated PNG of its own animation, frozen a few times a second: Chromium restyles
// and repaints an animated SVG image about 55 times a second, near 10 points of renderer CPU for one
// face, while it plays an animated PNG by itself.
import { useCallback, useEffect, useState } from 'react'
import { animatedAvatarSrc } from '../../../../shared/avatars/drawing/animated-avatar'
import {
  AVATAR_LOOP_SECONDS,
  type AvatarDrawingState
} from '../../../../shared/avatars/drawing/avatar-drawing-motion'
import type { AvatarDrawing } from '../../../../shared/avatars/drawing/avatar-drawing-sanitizer'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import { animatedPng } from '../../../../shared/avatars/animated-png'
import {
  generatedAvatar,
  type GeneratedAvatarStyle
} from '../../../../shared/avatars/generated-avatar'

// Glass drifts over 18 s, under 3 of 255 levels per twelfth of a second, so half the stills look the
// same and cost half to play.
const FRAMES_PER_SECOND: Record<GeneratedAvatarStyle, number> = { 'gaze-3d': 12, glass: 6 }
/** A still's side in device pixels: a 32px sidebar face on a 2x screen. */
const STILL_SIZE = 64
/** The same for a drawing on a bot's own page, up to 80px. */
const LARGE_STILL_SIZE = 160
// A breath is slow; a hop or a nod needs more stills to look like one.
const DRAWING_FRAMES_PER_SECOND: Record<AvatarDrawingState, number> = {
  idle: 10,
  thinking: 10,
  working: 16,
  'needs-you': 16,
  happy: 20
}

// Each face is encoded once a session; one let go returns its image.
const motions = new BoundedMap<string, Promise<string | null>>({
  maxEntries: 32,
  onEvict: (motion) => void motion.then((src) => src && URL.revokeObjectURL(src))
})

/** The moving face of `style` drawn from `seed` once encoded; null while it encodes or with no seed. */
export function useFaceMotion(style: GeneratedAvatarStyle, seed: string | null): string | null {
  const encode = useCallback((): Promise<string | null> => {
    const svg = generatedAvatar(style, seed ?? '', true).svg
    // The face loops on its longest animation; the shorter ones restart with it.
    const seconds = Math.max(
      ...Array.from(svg.matchAll(/animation:([\d.]+)s/g), (match) => Number(match[1]))
    )
    return encodeMotion({
      seconds,
      framesPerSecond: FRAMES_PER_SECOND[style],
      size: STILL_SIZE,
      still: (at) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(frozenAt(svg, at))}`
    })
  }, [style, seed])
  return useMotion(seed === null ? null : `${style}\u0000${seed}`, encode)
}

/** A drawn avatar moving in `state` once encoded; null while it encodes, or with no `version`, which
 *  names the drawing's bytes. */
export function useDrawingMotion(
  drawing: AvatarDrawing | null,
  version: string | null,
  state: AvatarDrawingState,
  large: boolean
): string | null {
  const encode = useCallback(
    async (): Promise<string | null> =>
      drawing &&
      encodeMotion({
        seconds: AVATAR_LOOP_SECONDS[state],
        framesPerSecond: DRAWING_FRAMES_PER_SECOND[state],
        size: large ? LARGE_STILL_SIZE : STILL_SIZE,
        still: (at) => animatedAvatarSrc(drawing, state, at)
      }),
    [drawing, state, large]
  )
  return useMotion(
    drawing && version ? `drawing\u0000${version}\u0000${state}\u0000${large}` : null,
    encode
  )
}

function useMotion(key: string | null, encode: () => Promise<string | null>): string | null {
  const [shown, setShown] = useState<{ key: string; src: string } | null>(null)
  useEffect(() => {
    if (key === null) {
      return
    }
    let live = true
    void keptMotion(key, encode).then((src) => {
      if (live && src) {
        setShown({ key, src })
      }
    })
    return () => {
      live = false
    }
  }, [key, encode])
  return key !== null && shown?.key === key ? shown.src : null
}

function keptMotion(key: string, encode: () => Promise<string | null>): Promise<string | null> {
  const known = motions.get(key)
  if (known) {
    return known
  }
  const motion = encode().catch((error: unknown) => {
    console.error('Failed to draw a moving face:', error)
    return null
  })
  motions.set(key, motion)
  return motion
}

type MotionStills = {
  seconds: number
  framesPerSecond: number
  /** A still's side in device pixels. */
  size: number
  /** The picture `at` seconds into its loop, as an image URL. */
  still: (at: number) => string
}

/** Null without a 2D canvas: the face then stays still. */
async function encodeMotion({
  seconds,
  framesPerSecond,
  size,
  still: stillAt
}: MotionStills): Promise<string | null> {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d')
  if (!context) {
    return null
  }
  const stills: Uint8Array[] = []
  for (let frame = 0; frame < Math.round(seconds * framesPerSecond); frame += 1) {
    const still = new Image(size, size)
    still.src = stillAt(frame / framesPerSecond)
    // One still per turn, so encoding never holds the main thread for long.
    await still.decode()
    context.clearRect(0, 0, size, size)
    context.drawImage(still, 0, 0, size, size)
    const png = await canvas.convertToBlob({ type: 'image/png' })
    stills.push(new Uint8Array(await png.arrayBuffer()))
  }
  const moving = animatedPng(stills, framesPerSecond)
  return URL.createObjectURL(new Blob([moving], { type: 'image/png' }))
}

/** The face held still at `seconds` into its animation. */
function frozenAt(svg: string, seconds: number): string {
  return svg.replace(
    /<\/svg>$/,
    `<style>*{animation-play-state:paused!important;animation-delay:-${seconds.toFixed(3)}s!important}</style></svg>`
  )
}
