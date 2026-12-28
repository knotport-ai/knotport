import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  APP_ICON_OPTIONS,
  DEFAULT_APP_ICON_ID
} from '../../../../shared/app-lifecycle/identity/app-icon'
import { APP_ICON_ACCENTS } from '../../../../shared/app-lifecycle/identity/app-icon-accent'
import { contrastRatio, hexToRgb, mix } from '../../../../shared/color/rgba-contrast'

const css = readFileSync(
  fileURLToPath(new URL('../../assets/main.css', import.meta.url)),
  'utf8'
).replace(/\/\*[\s\S]*?\*\//g, '')
const ICONS = APP_ICON_OPTIONS.map(({ id }) => id)
const WHITE = hexToRgb('#ffffff')

/** Every value main.css declares for a token, light block first. */
const valuesOf = (name: string): string[] =>
  [...css.matchAll(new RegExp(`[\\s;{]${name}:\\s*([^;{}]+);`, 'g'))].map((match) =>
    match[1].replace(/\s+/g, ' ').trim()
  )

/** The light glass of one theme: its base and the corner washes it declares. */
function lightGlass(id: string): string[] {
  const selector =
    id === DEFAULT_APP_ICON_ID
      ? `:root:not(.dark):is([data-app-icon='${id}'], :not([data-app-icon]))`
      : `:root:not(.dark)[data-app-icon='${id}']`
  const start = css.indexOf(`\n${selector} {`)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  const rule = css.slice(start, css.indexOf('}', start))
  return [...rule.matchAll(/--(?:worktree-sidebar|shell-wash-\w+):\s*(#[0-9a-f]{6})/g)].map(
    (match) => match[1]
  )
}

const chroma = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex)
  return Math.max(r, g, b) - Math.min(r, g, b)
}

describe('shell glass', () => {
  it.each(ICONS)('%s keeps quiet text at 4.5:1 over its deepest light wash', (id) => {
    const text = hexToRgb(valuesOf('--shell-muted-foreground')[0])
    const glass = lightGlass(id)
    expect(glass.length).toBeGreaterThanOrEqual(3)
    for (const color of glass) {
      expect(contrastRatio(text, hexToRgb(color)), color).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('gives dark one neutral glass: no theme colors its corners', () => {
    const [none, dark, light] = valuesOf('--shell-wash')
    expect(none).toBe('none')
    expect(dark).toBe('linear-gradient(rgb(255 255 255 / 0.045), rgb(255 255 255 / 0))')
    expect(light).toContain('radial-gradient')
    expect(css).toMatch(/:root:not\(\.dark, \[data-reduce-effects\]\) \{\s*--shell-wash:/)
    // Only light rules may set a corner wash.
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*--shell-wash-\w+:[^{}]*)\}/g)) {
      expect(match[1]).toContain(':root:not(.dark)')
    }
    const darkGlass = /\n\.dark \{[^}]*?--worktree-sidebar:\s*(#[0-9a-f]{6})/.exec(css)?.[1]
    expect(chroma(darkGlass ?? '#ff0000')).toBeLessThanOrEqual(3)
  })
})

describe('window material and theme image', () => {
  it('hides the card behind the page, and the copy of its left end a fold displays', () => {
    const root = ':root:is([data-window-material], [data-theme-background]) [data-shell-card]'
    const hidden = [...css.matchAll(/([^{}]+)\{\s*visibility: hidden;\s*\}/g)].flatMap((match) =>
      match[1].split(',\n').map((selector) => selector.replace(/\s+/g, ' ').trim())
    )
    expect(hidden).toContain(`${root} [data-workspace-shell-content]::before`)
    expect(hidden).toContain(`${root} [data-shell-card-cap]`)
  })

  it('gives a folded list the fill of its column, which a fold leaves as wide as the rail', () => {
    const list =
      ':root:is([data-window-material], [data-theme-background]) [data-shell-card] [data-app-left-column]:not([data-sidebar-tinted]) > [data-left-column-list][data-list-folded]'
    const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
      (match) => match[1].replace(/\s+/g, ' ').trim() === list
    )
    // The shadow is the band beside the app header, above the list.
    expect(rule?.[2].replace(/\s+/g, ' ').trim()).toBe(
      'background-color: var(--shell-frame); box-shadow: 0 calc(-1 * var(--app-header-height)) var(--shell-frame);'
    )
  })
})

describe('Quiet', () => {
  it('has no hue in its glass or its accents', () => {
    for (const color of lightGlass('quiet')) {
      expect(chroma(color), color).toBeLessThanOrEqual(3)
    }
    for (const { fill, ink } of Object.values(APP_ICON_ACCENTS.quiet)) {
      expect(chroma(fill), fill).toBeLessThanOrEqual(4)
      expect(chroma(ink), ink).toBeLessThanOrEqual(4)
    }
  })

  it('keeps ink at 4.5:1 on its glass, its cards and its raised rows', () => {
    const light = hexToRgb(APP_ICON_ACCENTS.quiet.light.ink)
    for (const surface of [...lightGlass('quiet'), '#ffffff']) {
      expect(contrastRatio(light, hexToRgb(surface)), surface).toBeGreaterThanOrEqual(4.5)
    }
    const dark = hexToRgb(APP_ICON_ACCENTS.quiet.dark.ink)
    const glass = hexToRgb('#272729')
    for (const lift of [0, 5, 10]) {
      expect(contrastRatio(dark, mix(WHITE, glass, lift)), `${lift}%`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
