// The sidebar's three pages, and the starred conversations in the grid above them.
import { normalizePinnedIds, removePinnedIds } from '../sidebar-pins'

export const SIDEBAR_PAGES = ['bots', 'people', 'groups'] as const
export type SidebarPage = (typeof SIDEBAR_PAGES)[number]

export function parseSidebarPage(value: unknown): SidebarPage {
  return SIDEBAR_PAGES.find((page) => page === value) ?? 'bots'
}

export function sidebarPageAt(index: number): SidebarPage {
  return SIDEBAR_PAGES[Math.max(0, Math.min(SIDEBAR_PAGES.length - 1, index))]!
}

/** Three rows of four. */
export const SIDEBAR_STARS_MAX = 12

/** What a star points at: a bot by host and id, a person by account, a group by conversation or room. */
export type SidebarStarKey = `${'bot' | 'person' | 'group'}:${string}`

export function sidebarStarKey(kind: 'bot' | 'person' | 'group', id: string): SidebarStarKey {
  return `${kind}:${id}`
}

export function isSidebarStarKey(value: string): value is SidebarStarKey {
  return /^(?:bot|person|group):./.test(value)
}

export function normalizeSidebarStars(value: unknown): SidebarStarKey[] {
  return normalizePinnedIds(value).filter(isSidebarStarKey)
}

/**
 * Adds a star at the end, or removes it. Null when the grid is full: `resolved` lists the stars on screen, so
 * ones whose bot, person or group is gone make way instead of taking a slot.
 */
export function toggleSidebarStar(
  current: readonly SidebarStarKey[],
  key: SidebarStarKey,
  resolved: readonly SidebarStarKey[] = current
): readonly SidebarStarKey[] | null {
  if (current.includes(key)) {
    return current.filter((entry) => entry !== key)
  }
  if (current.length < SIDEBAR_STARS_MAX) {
    return [...current, key]
  }
  const shown = new Set(resolved)
  const kept = current.filter((entry) => shown.has(entry))
  return kept.length < SIDEBAR_STARS_MAX ? [...kept, key] : null
}

export function removeSidebarStars(
  current: readonly SidebarStarKey[],
  keys: readonly SidebarStarKey[]
): readonly SidebarStarKey[] {
  const next = removePinnedIds(current, keys)
  return next === current ? current : normalizeSidebarStars(next)
}
