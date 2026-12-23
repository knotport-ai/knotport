import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  hexToRgb,
  mix,
  over,
  type Rgba
} from '../../../../../shared/color/rgba-contrast'
import { PLUGIN_APP_THEME_TOKENS } from '../../../../../shared/plugins/artifacts/plugin-theme-artifact'
import { APPROVAL_SURFACE, approvalCardFrameClasses } from './native-chat-approval-card-frame'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const card = read('./native-chat-approval-card.css').replace(/\/\*[\s\S]*?\*\//g, '')
const main = read('../../../assets/main.css')

const rule = (selector: string): string => {
  const start = card.indexOf(`${selector} {`)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  return card.slice(start, card.indexOf('}', start))
}
const hostToken = (name: string, dark: boolean): Rgba => {
  const values = [...main.matchAll(new RegExp(`--knotport-security-${name}: (#\\w+);`, 'g'))]
  expect(values, name).toHaveLength(2)
  return hexToRgb(values[dark ? 1 : 0]![1]!)
}
const percent = (css: string, pattern: RegExp): number => Number(pattern.exec(css)?.[1])

it('paints every card and the worker dock on one borderless surface', () => {
  const place = { stacked: false, joined: false }
  expect(approvalCardFrameClasses(place).card).toContain(APPROVAL_SURFACE)
  expect(approvalCardFrameClasses({ ...place, stacked: true }).card).toContain(APPROVAL_SURFACE)
  expect(approvalCardFrameClasses(place).card).not.toMatch(/\b(border|outline-\[|bg-)/)
  // Joined cards stand on the dock's surface, with their words still host-owned.
  const joined = approvalCardFrameClasses({ ...place, joined: true }).card
  expect(joined).not.toContain('native-chat-approval-surface')
  expect(joined).toContain('native-chat-approval-ink')
})

it('pads the card evenly, so its 6px buttons sit concentric in its 16px corners', () => {
  const classes = approvalCardFrameClasses({ stacked: false, joined: false }).card.split(' ')
  expect(classes.filter((c) => /^(p[xytrbl]?|gap)-/.test(c))).toEqual(['gap-2', 'p-2.5'])
  expect(rule('.native-chat-approval-surface')).toContain('border-radius: 16px')
})

it('reads every color from host-owned tokens by name', () => {
  // A theme sets --card, --foreground and --chat-*; any of those here would let it hide consent.
  const vars = [...card.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]!)
  expect(vars.length).toBeGreaterThan(5)
  const defined = [...rule('.native-chat-approval-ink').matchAll(/(--[\w-]+):/g)].map((m) => m[1]!)
  for (const name of vars) {
    expect(
      name.startsWith('--knotport-security-') ||
        name === '--native-chat-approval-tint' ||
        defined.includes(name),
      name
    ).toBe(true)
  }
  for (const name of ['--chat-foreground', '--chat-foreground-faint', '--chat-code-foreground']) {
    expect(defined).toContain(name)
  }
})

it('leaves plugin themes no token that reaches the surface', () => {
  expect(PLUGIN_APP_THEME_TOKENS.filter((token) => /security|approval/.test(token))).toEqual([])
})

describe.each([
  ['light', false],
  ['dark', true]
])('in %s', (_name, dark) => {
  const foreground = hostToken('foreground', dark)
  const base = hostToken('card', dark)
  const tint = percent(
    rule(dark ? '.dark .native-chat-approval-surface' : '.native-chat-approval-surface'),
    /--native-chat-approval-tint: ([\d.]+)%/
  )
  const surface = mix(foreground, base, tint)
  const previewTint = percent(rule('.native-chat-approval-preview'), /foreground\) ([\d.]+)%/)
  const preview = over([foreground[0], foreground[1], foreground[2], previewTint / 100], surface)

  it('stands apart from the host canvas without an outline', () => {
    const canvas = dark
      ? mix(foreground, hostToken('background', dark), 5)
      : hostToken('background', dark)
    expect(tint).toBe(dark ? 6.5 : 3.4)
    expect(Math.abs(surface[0] - canvas[0])).toBeGreaterThanOrEqual(dark ? 12 : 8)
    expect(APPROVAL_SURFACE).toContain('shadow-[')
  })

  it('keeps the request and its preview readable', () => {
    const ink = mix(foreground, base, 88)
    const faint = hostToken('muted-foreground', dark)
    for (const paper of [surface, preview]) {
      expect(contrastRatio(ink, paper)).toBeGreaterThanOrEqual(7)
      expect(contrastRatio(faint, paper)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the default answer filled apart from the card', () => {
    const primary = hostToken('primary', dark)
    expect(contrastRatio(primary, surface)).toBeGreaterThanOrEqual(7)
    expect(contrastRatio(hostToken('primary-foreground', dark), primary)).toBeGreaterThanOrEqual(7)
  })
})
