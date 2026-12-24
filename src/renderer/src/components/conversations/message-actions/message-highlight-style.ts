/**
 * Shared borderless transient wash for quote/reply/pin jump-to-message targets.
 * Keeping inset padding on every row avoids layout shift when highlighting toggles, and
 * `duration-700` lets the soft accent tint dissolve smoothly back to transparent.
 */
export const MESSAGE_ROW_HIGHLIGHT_BASE_CLASS =
  'rounded-lg px-2 -mx-2 py-0.5 transition-colors duration-700'

export const MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS =
  'bg-theme-accent/[0.09] dark:bg-theme-accent/[0.13]'

export const MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS = 'bg-transparent'

export const messageRowHighlightClass = (active: boolean): string =>
  active ? MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS : MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
