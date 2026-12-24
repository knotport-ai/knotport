import { normalizeAppIconId, type AppIconId } from './app-icon'

/** One color scheme's accent for an app icon. */
export type AppIconAccent = {
  /** Switch tracks, progress fills and solid accents; needs only 3:1 as a non-text mark. */
  fill: string
  /** Accent text (mentions, links, pressed labels): 4.5:1 on the canvas, cards and the fill's 14–16% wash. */
  ink: string
  /** Text on the fill: accentInkHex(fill), so 4.5:1 or better. */
  label: string
}

/**
 * Each official icon's accent, the same tokens the iOS and Android apps use. Taken from the icon's
 * knot color; Milk White has no hue, so it takes the phone apps' soft sage green, and Quiet stays
 * monochrome: ink black in light, white in dark. main.css paints these as --app-icon-accent; app-icon-accent.test.ts keeps the two in step.
 */
export const APP_ICON_ACCENTS: Readonly<
  Record<AppIconId, Readonly<Record<'light' | 'dark', AppIconAccent>>>
> = {
  orange: {
    light: { fill: '#ce4000', ink: '#b33700', label: '#fafafa' },
    dark: { fill: '#f34d04', ink: '#fa5415', label: '#171717' }
  },
  caramel: {
    light: { fill: '#ba5116', ink: '#a94300', label: '#fafafa' },
    dark: { fill: '#cd632e', ink: '#dc713d', label: '#171717' }
  },
  coral: {
    light: { fill: '#e0163a', ink: '#c2002e', label: '#fafafa' },
    dark: { fill: '#f33449', ink: '#ff4655', label: '#171717' }
  },
  glacier: {
    light: { fill: '#007aaa', ink: '#006a94', label: '#fafafa' },
    dark: { fill: '#37baf9', ink: '#37baf9', label: '#171717' }
  },
  milk: {
    light: { fill: '#2f7449', ink: '#245e3a', label: '#fafafa' },
    dark: { fill: '#5ec082', ink: '#67ca8b', label: '#171717' }
  },
  quiet: {
    light: { fill: '#18181b', ink: '#27272a', label: '#fafafa' },
    dark: { fill: '#ffffff', ink: '#f4f4f5', label: '#171717' }
  }
}

/** The accent for a stored icon choice, which may be a retired or unknown id. */
export function appIconAccent(appIcon: unknown, scheme: 'light' | 'dark'): AppIconAccent {
  return APP_ICON_ACCENTS[normalizeAppIconId(appIcon)][scheme]
}
