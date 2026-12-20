import type { BotItemStatus } from './bot-items'

export type BotItemStatusGlyphKind = BotItemStatus | 'snoozed' | 'stale' | 'decide'

type Glyph = {
  color: { light: string; dark: string }
  ring?: 'solid' | 'dashed'
  paths?: readonly string[]
}

const MUTED = { light: '#64748B', dark: '#94A3B8' }
const AMBER = { light: '#A95105', dark: '#FDBA74' }

export const BOT_ITEM_GLYPH_VIEW_BOX = '0 0 14 14'
export const BOT_ITEM_GLYPH_RING = { cx: 7, cy: 7, r: 5.25 }
export const BOT_ITEM_GLYPH_DASH = '2 2.12'

export function botItemGlyphStrokeWidth(size: number): number {
  // Keep the full-size marks at 1.5 px and let compact marks scale with their geometry.
  return (1.5 * 14) / Math.max(size, 14)
}

export function botItemRowGlyph(
  status: BotItemStatus,
  snoozed: boolean,
  stale: boolean
): BotItemStatusGlyphKind {
  return snoozed ? 'snoozed' : stale ? 'stale' : status
}

export const BOT_ITEM_GLYPHS: Record<BotItemStatusGlyphKind, Glyph> = {
  needs_you: {
    color: AMBER,
    paths: [
      'M4.6 7V3.5a1 1 0 0 1 2 0v2.8-3.8a1 1 0 0 1 2 0v3.8-2.8a1 1 0 0 1 2 0v3.3-1.7a1 1 0 0 1 2 0v3.3a4.3 4.3 0 0 1-4.3 4.3h-.8a4.2 4.2 0 0 1-3-1.3L2 8.8a1.1 1.1 0 0 1 1.6-1.5l1 1'
    ]
  },
  decide: {
    color: AMBER,
    ring: 'solid',
    paths: ['M5.5 5.35a1.55 1.55 0 1 1 2.4 1.3c-.62.4-.9.74-.9 1.35M7 10.25h.01']
  },
  working: {
    color: { light: '#2563EB', dark: '#60A5FA' },
    paths: ['M7 1.75a5.25 5.25 0 1 1-5.25 5.25']
  },
  waiting: {
    color: { light: '#526592', dark: '#A5B4D3' },
    ring: 'solid',
    paths: ['M5.65 4.85v4.3m2.7-4.3v4.3']
  },
  planned: { color: MUTED, ring: 'dashed' },
  done: {
    color: { light: '#15803D', dark: '#4ADE80' },
    ring: 'solid',
    paths: ['m4.45 7.05 1.75 1.75 3.35-3.6']
  },
  canceled: { color: MUTED, ring: 'solid', paths: ['m3.3 10.7 7.4-7.4'] },
  snoozed: {
    color: { light: '#7C3AED', dark: '#C4B5FD' },
    ring: 'solid',
    paths: ['M7 4.1V7l1.75 1.15']
  },
  stale: { color: MUTED, ring: 'dashed', paths: ['M5.45 7h3.1'] }
}
