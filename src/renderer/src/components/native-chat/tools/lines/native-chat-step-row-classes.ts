// One step of an opened run. Its list starts 15px in, past the run's guide, so a row's tint never
// covers the guide; from there the icon stands at 22px and the words, with all they open to, at 42px.

export const NATIVE_CHAT_STEP_ROW_CLASS =
  'group/step flex min-h-6.5 w-full min-w-0 items-center gap-1.5 rounded-md px-1.75 text-left font-sans text-sm text-chat-process transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

export const NATIVE_CHAT_STEP_OPENS_CLASS =
  'cursor-pointer hover:bg-chat-process-hover hover:text-chat-process-strong'

export const NATIVE_CHAT_STEP_OPENED_CLASS = 'bg-chat-process-hover text-chat-process-strong'

export const NATIVE_CHAT_STEP_DETAIL_CLASS = 'ml-6.75'

/** A line at the turn's own level, a run's or a lone thought's: its icon in the 16px column under
 *  the turn's picture, its words at 22px. */
export const NATIVE_CHAT_RUN_ROW_CLASS =
  'group/step flex min-h-6 w-full min-w-0 items-center gap-1.5 rounded-md text-left text-sm leading-relaxed text-chat-process transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
