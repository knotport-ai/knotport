import type { CSSProperties } from 'react'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  normalizeLeftSidebarTintColor,
  normalizeLeftSidebarTintOpacity
} from '../../../../shared/sidebar-list/appearance/left-sidebar-appearance'
import { pluginAppThemeCssFallback } from '../../../../shared/plugins/artifacts/plugin-theme-css-fallbacks'
import { hostPillOutlineMixOver, type ColorProbe } from './plugin-theme-tokens'
import {
  contrastRatio,
  mix,
  over,
  rgbaToHex,
  type Rgba
} from '../../../../shared/color/rgba-contrast'

type LeftSidebarAppearanceSettings = Pick<
  GlobalSettings,
  'leftSidebarAppearanceMode' | 'leftSidebarTintColor' | 'leftSidebarTintOpacity'
>

/** Custom properties for a style prop; React's CSSProperties omits `--*` keys. */
export type LeftSidebarStyleVariables = CSSProperties & Record<`--${string}`, string>

/** Root variable holding the host pill outline mix measured for the tinted sidebar's colors. */
export const TINTED_HOST_PILL_OUTLINE_MIX_TOKEN = '--worktree-tinted-host-pill-outline-mix'

/** Marks the root while the tinted sidebar needs stronger muted inks than the app's (main.css). */
export const TINTED_SIDEBAR_INK_ATTRIBUTE = 'data-tinted-sidebar-ink'

/** The muted inks used on the tinted sidebar, and the root variables holding their readable versions. */
export const TINTED_SIDEBAR_INKS = [
  ['--muted-foreground', '--worktree-tinted-muted-foreground'],
  ['--shell-muted-foreground', '--worktree-tinted-shell-muted-foreground']
] as const

// Why 3:1: the floor for icons and focus rings (WCAG 1.4.11).
const MIN_INK_CONTRAST = 3

// Why round: the browser paints 8-bit channels, which can drop a just-passing mix under 3:1.
const painted = ([r, g, b, a]: Rgba): Rgba => [Math.round(r), Math.round(g), Math.round(b), a]

function buildTintedSurfaceVariables(background: string): LeftSidebarStyleVariables {
  const foreground = 'var(--foreground)'
  const accent = `color-mix(in srgb, ${foreground} 9%, ${background})`
  // Match global dark --border at 7%; the old 14% sidebar divider was too bright (#5906).
  const border = `color-mix(in srgb, ${foreground} 7%, ${background})`
  const ring = `color-mix(in srgb, ${foreground} 44%, ${background})`
  return {
    '--worktree-sidebar': background,
    '--worktree-sidebar-foreground': foreground,
    '--worktree-sidebar-accent': accent,
    '--worktree-sidebar-accent-foreground': foreground,
    '--worktree-sidebar-border': border,
    '--worktree-sidebar-ring': ring,
    // Mirror shadcn sidebar tokens inside this root for older descendants to follow the chosen appearance.
    '--sidebar': background,
    '--sidebar-foreground': foreground,
    '--sidebar-accent': accent,
    '--sidebar-accent-foreground': foreground,
    '--sidebar-border': border,
    '--sidebar-ring': ring,
    // Why `initial`: the chosen appearance owns this subtree, so a plugin theme's row colors yield
    // to each consumer's built-in fallback derived from the tokens above.
    '--worktree-sidebar-active': 'initial',
    '--worktree-sidebar-active-border': 'initial',
    // Why not the theme's mix: it was measured on the theme's sidebar, not this tint.
    '--worktree-host-pill-outline-mix': `var(${TINTED_HOST_PILL_OUTLINE_MIX_TOKEN}, 40%)`
  }
}

/** Style variables for the tinted left sidebar; undefined in every other mode. */
export function resolveLeftSidebarStyleVariables(
  settings: LeftSidebarAppearanceSettings | null | undefined
): LeftSidebarStyleVariables | undefined {
  if (settings?.leftSidebarAppearanceMode !== 'tinted') {
    return undefined
  }
  const tintColor = normalizeLeftSidebarTintColor(settings.leftSidebarTintColor)
  const tintOpacity = normalizeLeftSidebarTintOpacity(settings.leftSidebarTintOpacity)
  const tintPercent = Number((tintOpacity * 100).toFixed(2))
  return buildTintedSurfaceVariables(
    `color-mix(in srgb, ${tintColor} ${tintPercent}%, var(--background))`
  )
}

/** The app's text and the tinted sidebar's fill as painted; null in every other mode, or when a color can't be resolved. */
function tintedSurface(
  settings: LeftSidebarAppearanceSettings | null | undefined,
  app: { foreground: string; background: string },
  probe: ColorProbe
): { foreground: Rgba; sidebar: Rgba } | null {
  if (settings?.leftSidebarAppearanceMode !== 'tinted') {
    return null
  }
  const foreground = probe(app.foreground)
  const background = probe(app.background)
  const tint = probe(normalizeLeftSidebarTintColor(settings.leftSidebarTintColor))
  if (!foreground || !background || !tint) {
    return null
  }
  const opacity = normalizeLeftSidebarTintOpacity(settings.leftSidebarTintOpacity)
  return { foreground, sidebar: mix(tint, background, opacity * 100) }
}

const BLACK: Rgba = [0, 0, 0, 1]
const WHITE: Rgba = [255, 255, 255, 1]

/** `ink`, or the smallest step from it that reads on the surface: toward `text`, then past it toward black or white. */
function readableInk(ink: Rgba, text: Rgba, surface: Rgba): Rgba {
  // Why past the text: a theme's own text can be too pale for a strong tint. One of these two always reads.
  const extreme = contrastRatio(BLACK, surface) >= contrastRatio(WHITE, surface) ? BLACK : WHITE
  for (const [from, to] of [
    [ink, text],
    [text, extreme]
  ] as const) {
    for (let percent = 0; percent <= 100; percent++) {
      const candidate = painted(mix(to, from, percent))
      if (contrastRatio(candidate, surface) >= MIN_INK_CONTRAST) {
        return candidate
      }
    }
  }
  return extreme
}

/**
 * The given muted inks, readable on the tinted sidebar: one below 3:1 there moves toward the app's
 * text, and past it if the text is too pale as well. Null while they all read already, so the sidebar
 * keeps the app's own inks.
 */
export function tintedSidebarInks(
  settings: LeftSidebarAppearanceSettings | null | undefined,
  app: { foreground: string; background: string; inks: readonly string[] },
  probe: ColorProbe
): string[] | null {
  const surface = tintedSurface(settings, app, probe)
  if (!surface || surface.sidebar[3] < 1) {
    return null
  }
  const sidebar = painted(surface.sidebar)
  const text = painted(over(surface.foreground, sidebar))
  const inks = app.inks.map((value) => {
    const color = probe(value)
    if (!color) {
      return value
    }
    const ink = painted(over(color, sidebar))
    return contrastRatio(ink, sidebar) >= MIN_INK_CONTRAST
      ? value
      : rgbaToHex(readableInk(ink, text, sidebar))
  })
  return inks.some((ink, index) => ink !== app.inks[index]) ? inks : null
}

/**
 * The host pill outline mix for the tinted sidebar, measured on the colors it paints: the app's
 * text on the tint mixed into the app background, under the built-in selected wash. Null in every
 * other mode, or when a color can't be resolved.
 */
export function tintedSidebarHostPillOutlineMix(
  settings: LeftSidebarAppearanceSettings | null | undefined,
  app: { foreground: string; background: string; base: 'light' | 'dark' },
  probe: ColorProbe
): number | null {
  const surface = tintedSurface(settings, app, probe)
  const washRule = pluginAppThemeCssFallback('--worktree-sidebar-active', app.base)
  if (!surface || !washRule || !('tint' in washRule)) {
    return null
  }
  const { foreground, sidebar } = surface
  const wash: Rgba = [foreground[0], foreground[1], foreground[2], washRule.percent / 100]
  return hostPillOutlineMixOver(foreground, sidebar, wash)
}
