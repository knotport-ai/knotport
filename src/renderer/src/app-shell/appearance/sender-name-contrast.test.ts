import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { contrastRatio, hexToRgb, mix } from '../../../../shared/color/rgba-contrast'

const css = readFileSync(fileURLToPath(new URL('../../assets/main.css', import.meta.url)), 'utf8')

it.each(['light', 'dark'])('keeps %s sender names readable on forwarded records', (theme) => {
  const index = theme === 'light' ? 0 : 1
  const color = (token: string) => {
    const matches = [...css.matchAll(new RegExp(`  --${token}: (#[a-f0-9]{3,6});`, 'gi'))]
    return hexToRgb(matches[index]![1]!)
  }
  const ink = color('foreground')
  const popover = color('popover')
  // message-batch.css: the card is 5% ink, the dark sheet 6%; the light sheet is plain popover.
  const surfaces = [popover, mix(ink, popover, 5), mix(ink, popover, 6)]
  const names = [
    ...css.matchAll(
      /--color-group-sender-name-\d: color-mix\(\s*in srgb,\s*var\(--(group-rail-hue-\d)\) (\d+)%,\s*var\(--foreground\)\s*\)/g
    )
  ]
  expect(names).toHaveLength(7)
  for (const [, hue, share] of names) {
    const name = mix(color(hue!), ink, Number(share))
    for (const surface of surfaces) {
      expect(contrastRatio(name, surface), hue).toBeGreaterThanOrEqual(4.5)
    }
  }
})
