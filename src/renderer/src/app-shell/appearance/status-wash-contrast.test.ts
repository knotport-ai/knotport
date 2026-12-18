import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { contrastRatio, hexToRgb, mix } from '../../../../shared/color/rgba-contrast'

const css = readFileSync(fileURLToPath(new URL('../../assets/main.css', import.meta.url)), 'utf8')

function pair(token: string): string[] {
  const matches = [...css.matchAll(new RegExp(`  --${token}: (#[a-f0-9]{6}|[0-9]+%);`, 'gi'))]
  expect(matches, token).toHaveLength(2)
  return matches.map((match) => match[1])
}

it.each(['light', 'dark'])(
  'keeps %s status text readable on nested, raised and floating layers',
  (theme) => {
    const index = theme === 'light' ? 0 : 1
    for (const tone of ['neutral', 'success', 'warning', 'error', 'merged', 'info']) {
      const ink = hexToRgb(pair(`badge-${tone}`)[index])
      for (const layer of ['surface-raised', 'surface-inner', 'floating-surface']) {
        const background = hexToRgb(pair(layer)[index])
        for (const state of ['status-wash-mix', 'status-wash-hover-mix']) {
          const tint = mix(ink, background, Number.parseFloat(pair(state)[index]))
          expect(
            contrastRatio(ink, tint),
            [theme, tone, layer, state].join(' ')
          ).toBeGreaterThanOrEqual(5.1)
        }
      }
    }
  }
)
