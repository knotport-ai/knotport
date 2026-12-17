export function normalizeUnreadCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0
}

export function unreadMessageLabel(count: number): string {
  const total = normalizeUnreadCount(count)
  return total > 99 ? '99+' : total ? String(total) : ''
}
