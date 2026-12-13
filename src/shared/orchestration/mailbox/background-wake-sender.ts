/** Knotport's own sender for a chat worker's background-task wake: not the coordinator, and no new work. */
export const BACKGROUND_WAKE_SENDER = 'knotport:background-tasks'

/** A background job's exit wake: Knotport's sender, or the `knotport-bg-wake` helper's name for it. */
export function isBackgroundWakeSender(from: string | undefined): boolean {
  return from === BACKGROUND_WAKE_SENDER || from === 'knotport-bg-wake'
}

/** The name a send is stored under: both names of a background-task wake become Knotport's one sender. */
export function storedSenderName(from: string | undefined): string | undefined {
  return isBackgroundWakeSender(from) ? BACKGROUND_WAKE_SENDER : from
}
