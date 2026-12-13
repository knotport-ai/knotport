// A moving face as an animated PNG of its own animation, frozen a few times a second: Chromium restyles
// and repaints an animated SVG image about 55 times a second, near 10 points of renderer CPU for one
// face, while it plays an animated PNG by itself.
import { useEffect, useState } from 'react'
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

// Each face is encoded once a session; one let go returns its image.
const motions = new BoundedMap<string, Promise<string | null>>({
  maxEntries: 16,
  onEvict: (motion) => void motion.then((src) => src && URL.revokeObjectURL(src))
})

/** The moving face of `style` drawn from `seed` once encoded; null while it encodes or with no seed. */
export function useFaceMotion(style: GeneratedAvatarStyle, seed: string | null): string | null {
  const key = seed === null ? null : `${style}\u0000${seed}`
  const [shown, setShown] = useState<{ key: string; src: string } | null>(null)
  useEffect(() => {
    if (key === null || seed === null) {
      return
    }
    let live = true
    void faceMotion(key, style, seed).then((src) => {
      if (live && src) {
        setShown({ key, src })
      }
    })
    return () => {
      live = false
    }
  }, [key, style, seed])
  return key !== null && shown?.key === key ? shown.src : null
}

function faceMotion(
  key: string,
  style: GeneratedAvatarStyle,
  seed: string
): Promise<string | null> {
  const known = motions.get(key)
  if (known) {
    return known
  }
  const motion = encodeMotion(
    generatedAvatar(style, seed, true).svg,
    FRAMES_PER_SECOND[style]
  ).catch((error: unknown) => {
    console.error('Failed to draw a moving face:', error)
    return null
  })
  motions.set(key, motion)
  return motion
}

/** Null without a 2D canvas: the face then stays still. */
async function encodeMotion(svg: string, framesPerSecond: number): Promise<string | null> {
  // The face loops on its longest animation; the shorter ones restart with it.
  const seconds = Math.max(
    ...Array.from(svg.matchAll(/animation:([\d.]+)s/g), (match) => Number(match[1]))
  )
  const canvas = new OffscreenCanvas(STILL_SIZE, STILL_SIZE)
  const context = canvas.getContext('2d')
  if (!context) {
    return null
  }
  const stills: Uint8Array[] = []
  for (let frame = 0; frame < Math.round(seconds * framesPerSecond); frame += 1) {
    const still = new Image(STILL_SIZE, STILL_SIZE)
    still.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(frozenAt(svg, frame / framesPerSecond))}`
    // One still per turn, so encoding never holds the main thread for long.
    await still.decode()
    context.clearRect(0, 0, STILL_SIZE, STILL_SIZE)
    context.drawImage(still, 0, 0, STILL_SIZE, STILL_SIZE)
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
