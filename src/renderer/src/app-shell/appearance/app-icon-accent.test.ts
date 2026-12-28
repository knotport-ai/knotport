import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  APP_ICON_OPTIONS,
  DEFAULT_APP_ICON_ID
} from '../../../../shared/app-lifecycle/identity/app-icon'
import {
  APP_ICON_ACCENTS,
  appIconAccent
} from '../../../../shared/app-lifecycle/identity/app-icon-accent'
import { accentInkHex } from '../../../../shared/color/accent-ink'
import { contrastRatio, hexToRgb, mix } from '../../../../shared/color/rgba-contrast'
import { COMPOSER_MENTION_HIGHLIGHT_CLASS } from '../../components/people/composer/MentionHighlightTextarea'
import { chatSelectionMixOver, terminalChatSelectionMix } from './chat-selection-mix'
import { applyDocumentAppIcon } from './document-theme'
import type { ColorProbe } from './plugin-theme-tokens'
import { readCachedAppIcon, writeCachedAppIcon } from './theme-preference-cache'

const css = readFileSync(fileURLToPath(new URL('../../assets/main.css', import.meta.url)), 'utf8')
const SCHEMES = ['light', 'dark'] as const
const ICONS = APP_ICON_OPTIONS.map(({ id }) => id)
const ratio = (a: string, b: string): number => contrastRatio(hexToRgb(a), hexToRgb(b))
const hexProbe: ColorProbe = (value) =>
  /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value.trim()) ? hexToRgb(value.trim()) : null

/** The custom properties a main.css rule declares, for a selector written exactly as in the file. */
function declarationsOf(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {\n`)
  expect(start, `main.css rule ${selector}`).toBeGreaterThanOrEqual(0)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}\n', start))
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [
      match[1],
      match[2].replace(/\s+/g, ' ').trim()
    ])
  )
}

/** Every value main.css declares for a custom property, in file order (light block before dark). */
function valuesOf(name: string): string[] {
  return [...css.matchAll(new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;{}]+);`, 'g'))].map((match) =>
    match[1].replace(/\s+/g, ' ').trim()
  )
}

/** Resolves var() the way the cascade does for one element's custom properties. */
function resolve(value: string, vars: Readonly<Record<string, string>>): string {
  const trimmed = value.trim()
  if (!trimmed.startsWith('var(')) {
    return trimmed
  }
  const inner = trimmed.slice(4, -1)
  const comma = inner.indexOf(',')
  const name = (comma === -1 ? inner : inner.slice(0, comma)).trim()
  if (vars[name] !== undefined) {
    return resolve(vars[name], vars)
  }
  expect(comma, `${name} has no fallback`).toBeGreaterThan(-1)
  return resolve(inner.slice(comma + 1), vars)
}

const iconRule = (id: string): string =>
  id === DEFAULT_APP_ICON_ID ? `:root,\n[data-app-icon='${id}']` : `[data-app-icon='${id}']`

/** The root's accent variables for an icon in one scheme, as main.css's scheme blocks set them. */
function rootVars(id: string, scheme: 'light' | 'dark'): Record<string, string> {
  const schemeBlock = declarationsOf(
    scheme === 'light'
      ? `:root,\n.native-chat-appearance[data-native-chat-scheme='light']`
      : `.dark,\n.native-chat-appearance[data-native-chat-scheme='dark']`
  )
  return {
    ...declarationsOf(iconRule(id)),
    '--app-icon-accent': schemeBlock['--app-icon-accent'],
    '--app-icon-accent-ink': schemeBlock['--app-icon-accent-ink'],
    '--app-icon-accent-foreground': schemeBlock['--app-icon-accent-foreground'],
    '--theme-accent-foreground': schemeBlock['--theme-accent-foreground'],
    '--callout-note': schemeBlock['--callout-note']
  }
}

describe('app icon accents: the approved token table', () => {
  it('gives every official icon a light and a dark accent', () => {
    expect(Object.keys(APP_ICON_ACCENTS).sort()).toEqual([...ICONS].sort())
  })

  it.each(ICONS)('main.css paints %s with the shared table', (id) => {
    const { light, dark } = APP_ICON_ACCENTS[id]
    expect(declarationsOf(iconRule(id))).toEqual({
      '--app-icon-accent-light': light.fill,
      '--app-icon-accent-ink-light': light.ink,
      '--app-icon-accent-dark': dark.fill,
      '--app-icon-accent-ink-dark': dark.ink
    })
  })

  it('paints Quiet where no icon is set yet, and lets every chosen icon beat that fallback', () => {
    expect(DEFAULT_APP_ICON_ID).toBe('quiet')
    const fallback = css.indexOf(`\n${iconRule('quiet')} {\n`)
    for (const id of ICONS.filter((icon) => icon !== 'quiet')) {
      // `:root` and `[data-app-icon]` weigh the same, so file order decides which one paints.
      expect(css.indexOf(`\n${iconRule(id)} {\n`), id).toBeGreaterThan(fallback)
    }
  })

  it.each(SCHEMES)(
    'every %s label is accentInkHex of its fill and the one main.css paints',
    (s) => {
      const painted = rootVars(DEFAULT_APP_ICON_ID, s)['--app-icon-accent-foreground']
      for (const id of ICONS) {
        const { fill, label } = APP_ICON_ACCENTS[id][s]
        expect(label).toBe(accentInkHex(hexToRgb(fill)))
        expect(label).toBe(painted)
      }
    }
  )

  it('normalizes a stored choice the way the Dock icon does', () => {
    expect(appIconAccent('blue', 'light')).toBe(APP_ICON_ACCENTS.glacier.light)
    expect(appIconAccent('orange', 'light')).toBe(APP_ICON_ACCENTS.orange.light)
    expect(appIconAccent('classic', 'dark')).toBe(APP_ICON_ACCENTS.quiet.dark)
    expect(appIconAccent(undefined, 'light')).toBe(APP_ICON_ACCENTS.quiet.light)
  })
})

describe('app icon accents: the fallback chain', () => {
  const theme = valuesOf('--color-theme-accent')[0]
  const ink = valuesOf('--color-theme-accent-ink')[0]
  const fill = valuesOf('--color-theme-accent-fill')[0]

  it.each(ICONS.flatMap((id) => SCHEMES.map((s) => [id, s] as const)))(
    'paints %s (%s) as the accent, its ink and its fill on a built-in theme',
    (id, s) => {
      const vars = rootVars(id, s)
      const expected = APP_ICON_ACCENTS[id][s]
      expect(resolve(theme, vars)).toBe(expected.fill)
      expect(resolve(fill, vars)).toBe(expected.fill)
      expect(resolve(ink, vars)).toBe(expected.ink)
      expect(resolve(valuesOf('--color-theme-accent-foreground')[0], vars)).toBe(expected.label)
    }
  )

  it("keeps a custom theme's --text-link ahead of every icon", () => {
    for (const id of ICONS) {
      const vars = { ...rootVars(id, 'light'), '--text-link': '#b45309' }
      expect([resolve(theme, vars), resolve(fill, vars), resolve(ink, vars)]).toEqual([
        '#b45309',
        '#b45309',
        '#b45309'
      ])
      // A theme's fill override (its accent has no readable label) still wins for the button.
      expect(resolve(fill, { ...vars, '--theme-accent-fill': '#0969da' })).toBe('#0969da')
      // A theme's own label replaces the icon's.
      expect(
        resolve(valuesOf('--color-theme-accent-foreground')[0], {
          ...vars,
          '--theme-accent-foreground': '#000000'
        })
      ).toBe('#000000')
    }
  })

  it('falls back to the note blue where no icon accent is set', () => {
    expect(resolve(theme, { '--callout-note': '#0969da' })).toBe('#0969da')
    expect(resolve(ink, { '--callout-note': '#0969da' })).toBe('#0969da')
  })

  it('carries the icon into chat links and selection, after the theme link color', () => {
    const chain = 'var(--text-link, var(--app-icon-accent, var(--callout-note)))'
    expect(valuesOf('--chat-link')[0]).toContain(chain)
    expect(valuesOf('--chat-selection-surface')[0]).toContain(chain)
    expect(valuesOf('--color-theme-accent-fill-hover')[0]).toContain(chain)
  })
})

// The surfaces accent text sits on, as main.css paints them for the built-in themes.
const SURFACES = {
  light: { canvas: '#ffffff', card: '#ffffff' },
  dark: { canvas: '#0a0a0a', card: '#171717' }
} as const

describe('app icon accents: contrast', () => {
  it('reads the surfaces from main.css', () => {
    expect(declarationsOf(':root')['--background']).toBe('#fff')
    expect(declarationsOf(':root')['--card']).toBe('#fff')
    expect(declarationsOf('.dark')['--background']).toBe(SURFACES.dark.canvas)
    expect(declarationsOf('.dark')['--card']).toBe(SURFACES.dark.card)
  })

  it.each(ICONS.flatMap((id) => SCHEMES.map((s) => [id, s] as const)))(
    '%s (%s): label 4.5:1 on the fill, fill 3:1 as a mark, ink 4.5:1 on surfaces and washes',
    (id, s) => {
      const { fill, ink, label } = APP_ICON_ACCENTS[id][s]
      expect(ratio(fill, label)).toBeGreaterThanOrEqual(4.5)
      for (const surface of Object.values(SURFACES[s])) {
        expect(ratio(fill, surface)).toBeGreaterThanOrEqual(3)
        expect(ratio(ink, surface)).toBeGreaterThanOrEqual(4.5)
        // The mention wash (14%) and the pressed-toggle wash (16%) under the ink.
        for (const percent of [14, 16]) {
          const wash = mix(hexToRgb(fill), hexToRgb(surface), percent)
          expect(contrastRatio(hexToRgb(ink), wash)).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  )

  it('closes the light mention gap the note blue left on its own 14% wash', () => {
    const wash = (hex: string) => mix(hexToRgb(hex), hexToRgb('#ffffff'), 14)
    // Before: the note blue as mention text on its own wash.
    expect(contrastRatio(hexToRgb('#0969da'), wash('#0969da'))).toBeLessThan(4.5)
    for (const id of ICONS) {
      const { fill, ink } = APP_ICON_ACCENTS[id].light
      expect(contrastRatio(hexToRgb(ink), wash(fill))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('paints composer mentions in the accent ink over the accent wash', () => {
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).toContain('text-chat-mention-ink')
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).toContain('bg-chat-mention-surface')
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).not.toContain('callout-note')
  })
})

describe('app icon accents: semantic colors never follow the icon', () => {
  // The tokens allowed to read the icon's accent: the accent chain and the scheme blocks' own wiring.
  const ACCENT_CHAIN = new Set([
    '--app-icon-accent',
    '--app-icon-accent-ink',
    '--theme-accent-foreground',
    '--color-theme-accent',
    '--color-theme-accent-ink',
    '--color-theme-accent-fill',
    '--color-theme-accent-fill-hover',
    '--chat-accent',
    '--chat-accent-ink',
    '--chat-link',
    '--chat-selection-surface'
  ])
  const declarations = [...css.matchAll(/(--[\w-]+):\s*([^;{}]+);/g)].map(
    (match) => [match[1], match[2]] as const
  )

  it('reads --app-icon-accent only inside the accent chain', () => {
    const readers = declarations
      .filter(([, value]) => value.includes('--app-icon-accent'))
      .map(([name]) => name)
    expect(readers.length).toBeGreaterThan(0)
    expect(readers.filter((name) => !ACCENT_CHAIN.has(name))).toEqual([])
  })

  it.each([
    '--unread',
    '--unread-badge',
    '--unread-badge-foreground',
    '--unread-bell',
    '--chat-unread',
    '--badge-neutral',
    '--badge-success',
    '--badge-warning',
    '--badge-error',
    '--badge-info',
    '--status-success',
    '--presence-online',
    '--status-warning',
    '--status-warning-text',
    '--agent-question',
    '--agent-question-text',
    '--bot-activity-pill-needs-dot',
    '--bot-activity-pill-working-dot',
    '--bot-activity-pill-waiting-dot',
    '--destructive',
    '--callout-note'
  ])('%s takes no accent, link or icon color', (name) => {
    const values = valuesOf(name)
    expect(values.length).toBeGreaterThan(0)
    for (const value of values) {
      expect(value).not.toMatch(/app-icon|theme-accent|text-link/)
    }
  })

  it('keeps the unread badge red and the note blue that --chat-unread mixes', () => {
    expect(valuesOf('--unread-badge').slice(0, 2)).toEqual(['#dc2626', '#de2a2a'])
    expect(valuesOf('--callout-note').slice(0, 2)).toEqual(['#0969da', '#4493f8'])
    expect(valuesOf('--chat-unread')[0]).toContain('var(--callout-note)')
  })
})

describe('app icon accents: the document', () => {
  it('marks the root with the normalized icon', () => {
    const dataset: DOMStringMap = {}
    const root = { dataset }
    expect(applyDocumentAppIcon('coral', root)).toBe('coral')
    expect(root.dataset.appIcon).toBe('coral')
    expect(applyDocumentAppIcon('blue', root)).toBe('glacier')
    expect(applyDocumentAppIcon('orange', root)).toBe('orange')
    expect(applyDocumentAppIcon('watercolor', root)).toBe('quiet')
    expect(applyDocumentAppIcon(null, root)).toBe('quiet')
    expect(root.dataset.appIcon).toBe('quiet')
  })

  it('caches the icon for the next launch', () => {
    const store = new Map<string, string>()
    const storage: Storage = {
      get length() {
        return store.size
      },
      clear: () => store.clear(),
      key: (index: number) => [...store.keys()][index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      removeItem: (key: string) => void store.delete(key),
      setItem: (key: string, value: string) => void store.set(key, value)
    }
    const dataset: DOMStringMap = {}
    // A first launch has no cache, so its first paint is the default.
    expect(readCachedAppIcon(storage)).toBeNull()
    expect(applyDocumentAppIcon(readCachedAppIcon(storage), { dataset })).toBe('quiet')
    writeCachedAppIcon('orange', storage)
    expect(applyDocumentAppIcon(readCachedAppIcon(storage), { dataset })).toBe('orange')
    writeCachedAppIcon('milk', storage)
    expect(readCachedAppIcon(storage)).toBe('milk')
    expect(readCachedAppIcon(null)).toBeNull()
  })

  it.each(ICONS.flatMap((id) => SCHEMES.map((s) => [id, s] as const)))(
    'deepens a terminal-colored chat selection by the %s (%s) accent',
    (id, s) => {
      const colors =
        s === 'light'
          ? { foreground: '#3b3b3b', background: '#f4f1ea' }
          : { foreground: '#c8c8c8', background: '#1d1f21' }
      expect(terminalChatSelectionMix(colors, s, id, hexProbe)).toBe(
        chatSelectionMixOver(
          hexToRgb(colors.foreground),
          hexToRgb(colors.background),
          hexToRgb(APP_ICON_ACCENTS[id][s].fill),
          s
        )
      )
    }
  )
})
