import React, { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  AvatarUnreadBadge,
  avatarUnreadBadgeCutout,
  combineCutouts
} from '@/attention/unread/AvatarUnreadBadge'
import { useMessageCounts } from '@/attention/unread/message-counts'
import { QuietActivityDot } from '@/attention/unread/QuietActivityDot'
import { botSidebarEntryKey } from '@/components/bots/bot-sidebar-entry-keys'
import { useConversationMute } from '@/components/people/use-conversation-mute'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useAppStore } from '@/store'
import { SIDEBAR_STARS_MAX } from '../../../../../shared/sidebar-list/sidebar-pages'
import {
  openSidebarDirectoryEntry,
  selectSidebarEntryActive,
  useSidebarDirectory,
  type SidebarDirectoryEntry
} from './sidebar-directory'
import { FavoritesHighlight } from './favorites-highlight'
import { useSidebarBotSignals } from './sidebar-bot-signals'
import { SidebarEntryPicture } from './SidebarEntryPicture'
import { SidebarStarPicker } from './SidebarStarPicker'
import { StarMenuItem } from './StarMenuItem'

/** Up to twelve starred conversations, four to a row, above every page. Opening one leaves the page alone. */
export function SidebarFavorites(): React.JSX.Element {
  const t = useTranslate()
  const directory = useSidebarDirectory()
  const stars = useAppStore((s) => s.sidebarStars)
  const favorites = useMemo(() => {
    const byStar = new Map(directory.map((entry) => [entry.star, entry]))
    return stars.flatMap((star) => byStar.get(star) ?? []).slice(0, SIDEBAR_STARS_MAX)
  }, [directory, stars])
  useEffect(() => {
    useAppStore.getState().setResolvedSidebarStars(favorites.map((entry) => entry.star))
  }, [favorites])
  const active = useAppStore((s) =>
    favorites.findIndex((entry) => selectSidebarEntryActive(s, entry))
  )
  const gridRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLSpanElement>(null)
  const highlight = useRef<FavoritesHighlight | null>(null)
  useLayoutEffect(() => {
    const grid = gridRef.current
    const element = highlightRef.current
    if (!grid || !element) {
      return
    }
    const created = new FavoritesHighlight(grid, element, readPrefersReducedMotion)
    highlight.current = created
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => created.resize())
    observer?.observe(grid)
    return () => {
      observer?.disconnect()
      created.dispose()
      highlight.current = null
    }
  }, [])
  useLayoutEffect(() => highlight.current?.show(active), [active, favorites])
  return (
    <div
      ref={gridRef}
      role="group"
      aria-label={t('sidebar.star.title', 'Favorites')}
      data-sidebar-favorites=""
      className="sidebar-favorites"
    >
      <span ref={highlightRef} aria-hidden className="sidebar-favorites-highlight" />
      {favorites.map((entry, index) => (
        <FavoriteTile key={entry.star} entry={entry} active={index === active} />
      ))}
      {favorites.length < SIDEBAR_STARS_MAX ? (
        <SidebarStarPicker
          entries={directory}
          hint={
            favorites.length === 0
              ? t('sidebar.star.hint', 'Star the bots, people and groups you open most.')
              : null
          }
        />
      ) : null}
    </div>
  )
}

const FavoriteTile = memo(function FavoriteTile({
  entry,
  active
}: {
  entry: SidebarDirectoryEntry
  active: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const botKey =
    entry.kind === 'bot' || entry.kind === 'room'
      ? botSidebarEntryKey(entry.kind === 'bot' ? entry.bot : entry.group)
      : null
  const rowCount = useMessageCounts((s) => (botKey ? (s.rows.get(botKey) ?? 0) : 0))
  const signal = useSidebarBotSignals((s) => (botKey ? (s.signals.get(botKey) ?? null) : null))
  const rowDot = useMessageCounts((s) => botKey !== null && s.dots.has(botKey))
  const conversation =
    entry.kind === 'person'
      ? (entry.contact.conversation ?? null)
      : entry.kind === 'group'
        ? entry.group
        : null
  const { mark } = useConversationMute(conversation)
  // The same number or quiet dot as the entry's own row.
  const unread = botKey ? rowCount : mark.count
  const needsYou =
    signal === 'attention' || (entry.kind === 'group' && entry.group.needsYouCount > 0)
  const working = !needsYou && signal === 'working'
  const quiet = !needsYou && !working && (botKey ? rowDot : mark.dot)
  const state = needsYou
    ? t('sidebar.cardSlot.needsYou', 'Needs you')
    : working
      ? t('sidebar.cardSlot.working', 'Working')
      : null
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          title={entry.name}
          aria-current={active ? 'page' : undefined}
          data-sidebar-favorite={entry.star}
          className="sidebar-favorite"
          onClick={() => openSidebarDirectoryEntry(entry)}
        >
          <span className="relative block size-7">
            <span
              className="block size-7"
              style={combineCutouts(
                needsYou || working ? MARK_CUTOUT[needsYou ? 'needsYou' : 'working'] : undefined,
                quiet ? MARK_CUTOUT.quiet : undefined,
                avatarUnreadBadgeCutout(unread, 28)
              )}
            >
              <SidebarEntryPicture entry={entry} className="size-7 rounded-lg text-xs" />
            </span>
            {needsYou ? <span aria-hidden className="sidebar-favorite-needs-you" /> : null}
            {working ? (
              <span
                aria-hidden
                className="absolute -right-1 -bottom-1 flex size-3 items-center justify-center"
              >
                <AgentWorkingSpinner quiet />
              </span>
            ) : null}
            {quiet ? <QuietActivityDot className="absolute -top-0.5 -right-0.5" /> : null}
            <AvatarUnreadBadge count={unread} />
          </span>
          <span className="sidebar-favorite-name">{entry.name}</span>
          {state ? <span className="sr-only">{state}</span> : null}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent density="sidebar" className="min-w-[140px]">
        <StarMenuItem star={entry.star} />
      </ContextMenuContent>
    </ContextMenu>
  )
})

/** A 2px gap around a corner's mark, so the tile's own background shows through. */
const MARK_CUTOUT = {
  needsYou: {
    maskImage:
      'radial-gradient(circle at calc(100% - 1px) calc(100% - 1px), transparent 6px, #000 6.5px)'
  },
  working: {
    maskImage:
      'radial-gradient(circle at calc(100% - 2px) calc(100% - 2px), transparent 8px, #000 8.5px)'
  },
  quiet: {
    maskImage: 'radial-gradient(circle at calc(100% - 1px) 1px, transparent 5px, #000 5.5px)'
  }
} satisfies Record<string, React.CSSProperties>
