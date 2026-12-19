// Settings › Bots › Archive inactive chats, and the bounds every archive pass keeps; no imports, so
// settings defaults and RPC schemas can name them.

const DAY_MS = 24 * 60 * 60 * 1000

/** The idle periods Settings offers, in days; 0 is Off. */
export const BOT_CHAT_AUTO_ARCHIVE_DAY_CHOICES = [0, 3, 7, 14, 30] as const
export type BotChatAutoArchiveDays = (typeof BOT_CHAT_AUTO_ARCHIVE_DAY_CHOICES)[number]
export const DEFAULT_BOT_CHAT_AUTO_ARCHIVE_DAYS: BotChatAutoArchiveDays = 3

/** Unpinned chats inactive for at least 3 days (72h) automatically move from the sidebar to History. */
export const BOT_CHAT_INACTIVE_HISTORY_MS = 3 * DAY_MS

export function normalizeBotChatAutoArchiveDays(value: unknown): BotChatAutoArchiveDays {
  return (
    BOT_CHAT_AUTO_ARCHIVE_DAY_CHOICES.find((days) => days === value) ??
    DEFAULT_BOT_CHAT_AUTO_ARCHIVE_DAYS
  )
}

export function botChatAutoArchiveIdleMs(days: BotChatAutoArchiveDays): number {
  return days * DAY_MS
}

/** The shortest idle period an automatic archive accepts, whatever a client asks. */
export const BOT_CHAT_AUTO_ARCHIVE_MIN_IDLE_MS = DAY_MS

/** Chats one automatic pass archives at most; the rest wait for the next pass. */
export const BOT_CHAT_AUTO_ARCHIVE_BATCH = 40
