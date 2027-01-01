import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  hexToRgb,
  mix,
  rgbaToHex,
  type Rgba
} from '../../../../shared/color/rgba-contrast'
import type { ColorProbe } from './plugin-theme-tokens'
import {
  TINTED_SIDEBAR_INK_ATTRIBUTE,
  TINTED_SIDEBAR_INKS,
  tintedSidebarInks
} from './left-sidebar-appearance'

const probe: ColorProbe = (value) => (/^#[0-9a-f]{3,6}$/i.test(value) ? hexToRgb(value) : null)

/** An app's text and background, then the rail's ink and the status strip's: Knotport's own, and a
 *  terminal theme whose text is too pale for a strong tint. */
const APPS = {
  light: { foreground: '#0a0a0a', background: '#ffffff', inks: ['#696969', '#565656'] },
  dark: { foreground: '#f0f0f0', background: '#0a0a0a', inks: ['#acacac', '#acacac'] },
  solarized: { foreground: '#56696f', background: '#fdf6e3', inks: ['#5f6868', '#5f6868'] }
}
type Scheme = keyof typeof APPS

const tinted = (color: string, opacity: number) => ({
  leftSidebarAppearanceMode: 'tinted' as const,
  leftSidebarTintColor: color,
  leftSidebarTintOpacity: opacity
})

/** The tinted fill as the browser paints it, in whole channels. */
const surface = (scheme: Scheme, color: string, opacity: number): Rgba =>
  hexToRgb(rgbaToHex(mix(hexToRgb(color), hexToRgb(APPS[scheme].background), opacity * 100)))

const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')

describe('tintedSidebarInks', () => {
  it.each([
    ['light', '#18181b', 2.48],
    ['dark', '#ffffff', 2.77]
  ] as const)('lifts the muted ink to 3:1 under the strongest %s tint %s', (scheme, color, was) => {
    const sidebar = surface(scheme, color, 0.35)
    const app = APPS[scheme]
    expect(contrastRatio(hexToRgb(app.inks[0]), sidebar)).toBeCloseTo(was, 1)

    const inks = tintedSidebarInks(tinted(color, 0.35), app, probe)!
    for (const ink of inks) {
      expect(contrastRatio(hexToRgb(ink), sidebar), ink).toBeGreaterThanOrEqual(3)
    }
    // Only as far as it has to: still a muted ink, not the app's text.
    expect(contrastRatio(hexToRgb(inks[0]), sidebar)).toBeLessThan(3.15)
  })

  it('reads at every tint the setting allows, and changes only inks that did not', () => {
    const channels = ['00', '33', '66', '99', 'cc', 'ff']
    let lifted = 0
    for (const scheme of ['light', 'dark', 'solarized'] as const) {
      const app = APPS[scheme]
      for (const red of channels) {
        for (const green of channels) {
          for (const blue of channels) {
            for (const opacity of [0, 0.08, 0.2, 0.25, 0.3, 0.35]) {
              const color = `#${red}${green}${blue}`
              const sidebar = surface(scheme, color, opacity)
              const inks = tintedSidebarInks(tinted(color, opacity), app, probe)
              lifted += inks ? 1 : 0
              app.inks.forEach((own, index) => {
                const ink = inks?.[index] ?? own
                const label = `${scheme} ${color} at ${opacity}: ${ink}`
                expect(contrastRatio(hexToRgb(ink), sidebar), label).toBeGreaterThanOrEqual(3)
                if (contrastRatio(hexToRgb(own), sidebar) >= 3) {
                  expect(ink, label).toBe(own)
                }
              })
            }
          }
        }
      }
    }
    expect(lifted).toBeGreaterThan(0)
  })

  it('leaves the default tint and every untinted sidebar alone', () => {
    expect(tintedSidebarInks(tinted('#18181b', 0.08), APPS.light, probe)).toBeNull()
    expect(
      tintedSidebarInks(
        { ...tinted('#18181b', 0.35), leftSidebarAppearanceMode: 'default' },
        APPS.light,
        probe
      )
    ).toBeNull()
    expect(tintedSidebarInks(null, APPS.light, probe)).toBeNull()
  })

  it.each([
    ['toward black', '#18181b', APPS.solarized, 2.43],
    ['toward white', '#ffffff', { ...APPS.dark, foreground: '#9a9a9a', inks: ['#8a8a8a'] }, 2.2]
  ])('goes past a text that is itself below 3:1, %s', (_, color, app, textContrast) => {
    const sidebar = hexToRgb(rgbaToHex(mix(hexToRgb(color), hexToRgb(app.background), 35)))
    expect(contrastRatio(hexToRgb(app.foreground), sidebar)).toBeCloseTo(textContrast, 1)
    for (const ink of tintedSidebarInks(tinted(color, 0.35), app, probe)!) {
      expect(contrastRatio(hexToRgb(ink), sidebar), ink).toBeGreaterThanOrEqual(3)
      expect(contrastRatio(hexToRgb(ink), sidebar), ink).toBeLessThan(3.15)
    }
  })

  it('is read by main.css inside the tinted sidebar only', () => {
    const rule = css.match(
      new RegExp(
        `:root\\[${TINTED_SIDEBAR_INK_ATTRIBUTE}\\] \\[data-sidebar-tinted\\] \\{([^}]*)\\}`
      )
    )
    for (const [ink, token] of TINTED_SIDEBAR_INKS) {
      expect(rule?.[1]).toContain(`${ink}: var(${token});`)
    }
    for (const scheme of ['light', 'dark'] as const) {
      expect(css).toContain(`--muted-foreground: ${APPS[scheme].inks[0]};`)
    }
  })
})
