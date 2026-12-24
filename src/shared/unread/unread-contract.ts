/** What every client and the server agree a row counts. `unread-contract.json` holds the shared cases. */
export type UnreadRow = {
  /** Messages this person has not read. */
  unread: number
  /** Something moved here that was not written to this person. */
  quiet?: boolean
  muted?: boolean
  /** Its list shows the row, so there is somewhere to read what it counts. */
  listed?: boolean
}

export type UnreadRowMark = { count: number; dot: boolean }

export const UNREAD_NOTHING: UnreadRowMark = { count: 0, dot: false }

export function unreadRowMark({
  unread,
  quiet = false,
  muted = false,
  listed = true
}: UnreadRow): UnreadRowMark {
  if (!listed) {
    return UNREAD_NOTHING
  }
  const count = muted ? 0 : unread
  return { count, dot: count === 0 && (quiet || unread > 0) }
}

/** Every total is this sum over the rows it covers, so no total can disagree with its list. */
export function sumUnread(rows: readonly { count: number }[]): number {
  return rows.reduce((sum, row) => sum + row.count, 0)
}

/** What one host adds to its owner's phone badge. */
export function hostBadgeCount(host: { botUnread: number; needsYou: number }): number {
  return host.botUnread + host.needsYou
}

/** `mutedUntil` far in the future means until unmuted. An unreadable date is not a mute. */
export function isMutedUntil(mutedUntil: string | null | undefined, now: number): boolean {
  return mutedUntil ? Date.parse(mutedUntil) > now : false
}
