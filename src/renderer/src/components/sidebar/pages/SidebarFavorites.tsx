import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { closestCenter, DndContext, useSensor, useSensors } from '@dnd-kit/core'
import { rectSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { openBotRowMenuFromKeyboard } from '@/components/bots/BotChatRowMenu'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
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
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useAppStore } from '@/store'
import { SIDEBAR_STARS_MAX } from '../../../../../shared/sidebar-list/sidebar-pages'
import {
  openSidebarDirectoryEntry,
  selectSidebarEntryActive,
  useSidebarDirectory,
  type SidebarDirectoryEntry
} from './sidebar-directory'
import { FavoritesHighlight } from './favorites-highlight'
import {
  FAVORITE_DRAG_DISTANCE,
  FavoritePointerSensor,
  favoriteMovedAnnouncement,
  favoritesDragAnnouncements,
  keepInGrid
} from './favorites-sorting'
import { useSidebarBotSignals } from './sidebar-bot-signals'
import { SidebarEntryPicture } from './SidebarEntryPicture'
import { SidebarStarPicker } from './SidebarStarPicker'
import { StarMenuItem } from './StarMenuItem'

/**
 * Up to twelve starred conversations, four to a row, above every page. Opening one leaves the page alone. A tile
 * drags into any place, and its menu moves it one place left or right.
 */
export function SidebarFavorites(): React.JSX.Element {
  const t = useTranslate()
  const directory = useSidebarDirectory()
  const stars = useAppStore((s) => s.sidebarStars)
  const favorites = useMemo(() => {
    const byStar = new Map(directory.map((entry) => [entry.star, entry]))
    return stars.flatMap((star) => byStar.get(star) ?? []).slice(0, SIDEBAR_STARS_MAX)
  }, [directory, stars])
  const keys = useMemo(() => favorites.map((entry) => entry.star), [favorites])
  useEffect(() => {
    useAppStore.getState().setResolvedSidebarStars(keys)
  }, [keys])
  const active = useAppStore(
    (s) => favorites.find((entry) => selectSidebarEntryActive(s, entry))?.star ?? null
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
  const sensors = useSensors(
    useSensor(FavoritePointerSensor, { activationConstraint: { distance: FAVORITE_DRAG_DISTANCE } })
  )
  const [announcement, setAnnouncement] = useState('')
  const move = (entry: SidebarDirectoryEntry, by: -1 | 1): void => {
    const to = keys.indexOf(entry.star) + by
    if (keys[to] && useAppStore.getState().moveSidebarStar(entry.star, keys[to])) {
      setAnnouncement(favoriteMovedAnnouncement(entry.name, to, keys.length, t))
    }
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[keepInGrid]}
      accessibility={{ announcements: favoritesDragAnnouncements(favorites, t) }}
      onDragStart={() => highlight.current?.follow(true)}
      onDragCancel={() => highlight.current?.follow(false)}
      onDragEnd={({ active: dragged, over }) => {
        highlight.current?.follow(false)
        const key = keys.find((star) => star === dragged.id)
        const target = keys.find((star) => star === over?.id)
        if (key && target) {
          useAppStore.getState().moveSidebarStar(key, target)
        }
      }}
    >
      <div
        ref={gridRef}
        role="group"
        aria-label={t('sidebar.star.title', 'Favorites')}
        data-sidebar-favorites=""
        className="sidebar-favorites"
      >
        <span ref={highlightRef} aria-hidden className="sidebar-favorites-highlight" />
        <SortableContext items={keys} strategy={rectSortingStrategy}>
          {favorites.map((entry, index) => (
            <FavoriteTile
              key={entry.star}
              entry={entry}
              active={entry.star === active}
              canMoveLeft={index > 0}
              canMoveRight={index < favorites.length - 1}
              onMove={move}
            />
          ))}
        </SortableContext>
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
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-sidebar-favorites-status=""
          className="sr-only"
        >
          {announcement}
        </span>
      </div>
    </DndContext>
  )
}

/** A tile follows the pointer once dragged; the others slide aside, and under reduced motion jump. */
function FavoriteTile({
  entry,
  active,
  canMoveLeft,
  canMoveRight,
  onMove
}: {
  entry: SidebarDirectoryEntry
  active: boolean
  canMoveLeft: boolean
  canMoveRight: boolean
  onMove: (entry: SidebarDirectoryEntry, by: -1 | 1) => void
}): React.JSX.Element {
  const t = useTranslate()
  const reduced = usePrefersReducedMotion()
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id: entry.star,
    ...(reduced ? { transition: null } : {})
  })
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          // Only the pointer drags: the sortable's own attributes would take Enter and Space, which open the tile.
          {...listeners}
          ref={setNodeRef}
          type="button"
          title={entry.name}
          aria-current={active ? 'page' : undefined}
          aria-keyshortcuts="Shift+F10"
          data-sidebar-favorite={entry.star}
          data-dragging={isDragging || undefined}
          className="sidebar-favorite"
          style={{ transform: CSS.Translate.toString(transform), transition }}
          onClick={() => openSidebarDirectoryEntry(entry)}
          onKeyDown={openBotRowMenuFromKeyboard}
        >
          <FavoriteFace entry={entry} />
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent density="sidebar" className="min-w-[140px]">
        {canMoveLeft || canMoveRight ? (
          <>
            <ContextMenuItem disabled={!canMoveLeft} onSelect={() => onMove(entry, -1)}>
              {t('sidebar.star.moveLeft', 'Move left')}
            </ContextMenuItem>
            <ContextMenuItem disabled={!canMoveRight} onSelect={() => onMove(entry, 1)}>
              {t('sidebar.star.moveRight', 'Move right')}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <StarMenuItem star={entry.star} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The picture, marks and name: unchanged while a drag moves the tile around them. */
const FavoriteFace = memo(function FavoriteFace({
  entry
}: {
  entry: SidebarDirectoryEntry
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
    <>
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
    </>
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
