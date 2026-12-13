import type { BotItemStatus } from './bot-items'

export type BotItemStatusGlyphKind = BotItemStatus | 'snoozed'

type Geometry = {
  ring?: { r: number; cy?: number; faded?: true; dashed?: true }
  paths?: readonly string[]
}

export const BOT_ITEM_GLYPH_GEOMETRY: Record<
  Exclude<BotItemStatusGlyphKind, 'needs_you'>,
  Geometry
> = {
  planned: { ring: { r: 8.3, dashed: true } },
  working: { ring: { r: 8.3, faded: true }, paths: ['M12 3.7a8.3 8.3 0 1 1-5.87 14.17'] },
  waiting: {
    paths: [
      'M5.3 3.7h13.4M5.3 20.3h13.4M6.8 3.7v2.2c0 2.5 3.1 4.3 5.2 6.1-2.1 1.8-5.2 3.6-5.2 6.1v2.2M17.2 3.7v2.2c0 2.5-3.1 4.3-5.2 6.1 2.1 1.8 5.2 3.6 5.2 6.1v2.2'
    ]
  },
  done: { ring: { r: 8.3 }, paths: ['m7.8 12.1 2.9 2.9 5.5-6.1'] },
  canceled: { ring: { r: 8.3 }, paths: ['M6.2 17.8 17.8 6.2'] },
  snoozed: {
    ring: { r: 6.8, cy: 13.4 },
    paths: ['m3.4 6.4 3.2-3.2m10.8 0 3.2 3.2M12 9.6v4l2.9 1.8']
  }
}
