// The status chip an open chat floats over its transcript: the worker dock's "3 running" and a bot
// chat's "2 needs you" under its title draw this one chip, so the two never drift apart.

// Raised over the transcript, opaque even when the chat's message-box surface is translucent.
export const WORKER_DOCK_SURFACE_CLASS =
  'pointer-events-auto border border-border bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] text-foreground'

export const CHAT_STATUS_CHIP_CLASS = `${WORKER_DOCK_SURFACE_CLASS} flex max-w-full overflow-hidden rounded-xl shadow-sm`

/** The chip's one row: its mark, its text, then the chevron of what it opens. */
export const CHAT_STATUS_CHIP_ROW_CLASS =
  'flex h-6 w-full min-w-0 items-center justify-start gap-2 rounded-[inherit] pr-2.5 pl-3 text-xs whitespace-nowrap'

export const CHAT_STATUS_CHIP_BUTTON_CLASS = `${CHAT_STATUS_CHIP_ROW_CLASS} hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`

/** Every mark (a dot, the running grid) sits in one 12px slot, so the text never moves. */
export const CHAT_STATUS_CHIP_MARK_CLASS = 'inline-flex size-3 shrink-0 items-center justify-center'

export const CHAT_STATUS_CHIP_DOT_CLASS = 'block size-2 rounded-full'

export const CHAT_STATUS_CHIP_CHEVRON_CLASS =
  'size-3 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none'
