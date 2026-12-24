import { describe, expect, it } from 'vitest'
import {
  animatedAvatarSrc,
  animatedAvatarSvg,
  AVATAR_TILE_COLOR,
  readAvatarDrawing
} from './animated-avatar'
import { AVATAR_LOOP_SECONDS, type AvatarDrawingState } from './avatar-drawing-motion'
import type { AvatarDrawing } from './avatar-drawing-sanitizer'

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" fill="#FF0000"/>
<g data-anim="back"><path d="M10 10h20v20z" fill="#111111"/></g>
<g data-anim="head"><circle cx="50" cy="70" r="40" fill="#EEEEEE"/>
<g data-anim="eyes" fill="#222222"><rect x="30" y="60" width="6" height="18" rx="3"/><rect x="56" y="60" width="6" height="18" rx="3"/></g></g>
</svg>`

function drawing(svg = SVG): AvatarDrawing {
  const read = readAvatarDrawing(svg)
  if (!read) {
    throw new Error('not a drawing')
  }
  return read
}

const count = (text: string, part: string): number => text.split(part).length - 1
const STATES = Object.keys(AVATAR_LOOP_SECONDS).filter(
  (state): state is AvatarDrawingState => state in AVATAR_LOOP_SECONDS
)

describe('an animated avatar', () => {
  it.each(STATES)('moves on its own and rests under reduced motion while %s', (state) => {
    const svg = animatedAvatarSvg(drawing(), state)
    expect(svg).toContain('infinite')
    expect(svg).toContain('@media (prefers-reduced-motion:reduce){*{animation:none!important}}')
    expect(svg).toContain('class="k-head"')
    expect(svg).toContain('class="k-back"')
  })

  it('stands on the one tile, never on the drawing’s own background', () => {
    const svg = animatedAvatarSvg(drawing(), 'idle')
    expect(svg).toContain(`fill="${AVATAR_TILE_COLOR}"`)
    expect(svg).not.toMatch(/ff0000/i)
  })

  it('closes each eye on its own middle', () => {
    const svg = animatedAvatarSvg(drawing(), 'idle')
    expect(count(svg, 'class="k-eye"')).toBe(2)
    expect(svg).toContain('class="k-eye" style="transform-origin:33px 69px"')
    expect(svg).toContain('class="k-eye" style="transform-origin:59px 69px"')
  })

  it('smiles with its eyes when happy, in the eyes’ own colour', () => {
    const svg = animatedAvatarSvg(drawing(), 'happy')
    expect(count(svg, 'stroke-linecap="round"')).toBe(2)
    expect(svg).toContain('stroke="#222222"')
    expect(svg).not.toContain('height="18"')
  })

  it('holds one moment of its loop when asked', () => {
    const svg = animatedAvatarSvg(drawing(), 'thinking', 1)
    expect(svg).toContain(' paused')
    expect(svg).toContain('-1s infinite paused')
    expect(svg).not.toContain('prefers-reduced-motion')
  })

  it('moves as far for its size on a larger canvas', () => {
    const large = drawing(SVG.replace('0 0 120 120', '0 0 240 240'))
    expect(animatedAvatarSvg(large, 'idle')).toContain(
      'class="k-head" style="transform-origin:76px 236px"'
    )
  })

  it('is one picture that loads nothing', () => {
    const src = animatedAvatarSrc(drawing(), 'working')
    expect(src.startsWith('data:image/svg+xml')).toBe(true)
    const text = decodeURIComponent(src).replace('http://www.w3.org/2000/svg', '')
    expect(text).not.toMatch(/https?:|url\(|<script|\son\w+=|<image|<foreignObject/i)
  })
})

it('reads nothing from what is not a drawing', () => {
  expect(readAvatarDrawing(null)).toBeNull()
  expect(readAvatarDrawing('<svg><script>alert(1)</script></svg>')).toBeNull()
  expect(readAvatarDrawing('hello')).toBeNull()
})
