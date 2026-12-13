// Compare the bundled project's picture to exact SVG digests from the pinned DiceBear reference.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import manifest from './__fixtures__/dicebear-api-icons/manifest.json'
import { AVATAR_RENDERER_VERSION } from './avatar-renderer-version'
import { PROJECT_PICTURE_ICONS, projectPictureIcon, projectPictureImage } from './project-picture'

const fixtures = manifest.fixtures
const svgHash = (svg: string): string => createHash('sha256').update(svg).digest('hex')

describe('project pictures', () => {
  it('match fixtures saved for this renderer, three seeds and a picked icon on a colour', () => {
    expect(manifest.rendererVersion).toBe(AVATAR_RENDERER_VERSION)
    expect(new Set(fixtures.map((fixture) => fixture.seed)).size).toBe(3)
  })

  it.each(fixtures)(
    'draw $file as the DiceBear reference does',
    ({ seed, icon, background, sha256 }) => {
      const { svg, src } = projectPictureImage({ seed, icon }, background ?? null)
      expect(svgHash(svg)).toBe(sha256)
      expect(decodeURIComponent(src.slice(src.indexOf(',') + 1))).toBe(svg)
    }
  )

  it('name the icon a seed draws, as the grid marks it', () => {
    expect(projectPictureIcon({ seed: 'knotport roadmap' })).toBe('bookshelf')
    expect(projectPictureIcon({ seed: 'knotport roadmap', icon: 'lightbulb' })).toBe('lightbulb')
  })

  it('offer every icon of the pinned style, and draw the seed’s own for one it lacks', () => {
    expect(PROJECT_PICTURE_ICONS).toHaveLength(145)
    expect(svgHash(projectPictureImage({ seed: 'knotport roadmap', icon: 'noSuchIcon' }).svg)).toBe(
      fixtures.find((fixture) => fixture.file === 'icons-2.svg')!.sha256
    )
  })
})
