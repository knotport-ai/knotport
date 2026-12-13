// Compare bundled avatars to exact SVG digests from the pinned DiceBear reference.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import gaze3dDefinition from '@dicebear/styles/gaze-3d.json'
import manifest from './__fixtures__/dicebear-api/manifest.json'
import { AVATAR_RENDERER_VERSION } from './avatar-renderer-version'
import { GAZE_3D_BACKGROUNDS, generatedAvatar, type GeneratedAvatarStyle } from './generated-avatar'

const BODY_COLOURS = gaze3dDefinition.colors.body.values
const BACKGROUND = /<rect width="100" height="100" fill="(#[0-9a-f]{6})"\/>/

const STYLES: readonly GeneratedAvatarStyle[] = ['gaze-3d', 'glass']

const fixtures = manifest.fixtures.map((fixture) => {
  const style = STYLES.find((each) => each === fixture.style)
  if (!style) {
    throw new Error(`A fixture names an unknown style: ${fixture.style}`)
  }
  return { ...fixture, style }
})

function mix(colour: string, share: number, under: string): string {
  const channels = (hex: string): number[] =>
    [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const below = channels(under)
  return `#${channels(colour)
    .map((value, index) => Math.round(value * share + below[index]! * (1 - share)))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`
}

describe('generated avatars', () => {
  it('match fixtures saved for this renderer', () => {
    expect(manifest.rendererVersion).toBe(AVATAR_RENDERER_VERSION)
    expect(new Set(fixtures.map((fixture) => fixture.style))).toEqual(new Set(['gaze-3d', 'glass']))
  })

  it.each(fixtures)(
    'draw $file as the DiceBear reference does',
    ({ style, seed, animated, sha256 }) => {
      const { svg, src } = generatedAvatar(style, seed, animated)
      const face = style === 'gaze-3d' ? svg.replace(BACKGROUND, '') : svg
      expect(createHash('sha256').update(face).digest('hex')).toBe(sha256)
      expect(decodeURIComponent(src.slice(src.indexOf(',') + 1))).toBe(svg)
    }
  )

  it.each(fixtures)('move in $file only when animated', ({ style, seed, animated }) => {
    const { svg } = generatedAvatar(style, seed, animated)
    expect(svg.includes('@keyframes')).toBe(animated)
    expect(svg.includes('prefers-reduced-motion')).toBe(animated)
  })

  it.each(fixtures.filter((fixture) => fixture.style === 'gaze-3d'))(
    'draw $file on the background of the reference body colour',
    ({ seed, animated, bodyColor }) => {
      expect(bodyColor).toBeDefined()
      expect(generatedAvatar('gaze-3d', seed, animated).svg.match(BACKGROUND)?.[1]).toBe(
        GAZE_3D_BACKGROUNDS[bodyColor!]
      )
    }
  )

  it('have a background for every Gaze 3D body colour: the body mixed 22% into the ink', () => {
    expect(Object.keys(GAZE_3D_BACKGROUNDS).toSorted()).toEqual(BODY_COLOURS.toSorted())
    for (const body of BODY_COLOURS) {
      expect(GAZE_3D_BACKGROUNDS[body]).toBe(mix(body, 0.22, '#0f172a'))
    }
  })
})
