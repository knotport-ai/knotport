import React, { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useMessageCounts } from '@/attention/unread/message-counts'
import { useUnifiedGroups } from '@/components/bots/use-unified-groups'
import { usePeople } from '@/components/people/use-people'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store'
import {
  SIDEBAR_PAGES,
  sidebarPageAt,
  type SidebarPage
} from '../../../../../shared/sidebar-list/sidebar-pages'
import {
  selectAnyBotNeedsYou,
  selectAnyBotUnread,
  useSidebarBotSignals
} from './sidebar-bot-signals'
import { SIDEBAR_PAGE_DETAILS, sidebarPagePanelId, sidebarPageTabId } from './sidebar-page-details'
import type { SidebarPagesController } from './sidebar-pages-controller'
import { registerSidebarSearch } from './sidebar-search-control'
import { SidebarSearch } from './SidebarSearch'

type TabDot = 'needs-you' | 'unread' | null

/** One row: the page switcher, and the search button that stretches over it. */
export function SidebarPagesToolbar({
  barRef,
  controllerRef,
  onLand
}: {
  barRef: React.RefObject<HTMLDivElement | null>
  controllerRef: React.RefObject<SidebarPagesController | null>
  onLand: (page: number) => void
}): React.JSX.Element {
  const [searchOpen, setSearchOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const openRef = useRef(false)
  const setOpen = (open: boolean): void => {
    if (openRef.current === open) {
      return
    }
    openRef.current = open
    if (open) {
      // The field must be focusable before it can take focus in this same key press.
      flushSync(() => setSearchOpen(true))
      controllerRef.current?.openSearch()
      inputRef.current?.focus({ preventScroll: true })
    } else {
      setSearchOpen(false)
      controllerRef.current?.closeSearch()
    }
  }
  const setOpenRef = useRef(setOpen)
  useEffect(() => {
    setOpenRef.current = setOpen
  })
  useEffect(
    () =>
      registerSidebarSearch(() => {
        const opens = !openRef.current && !barRef.current?.closest('[inert]')
        setOpenRef.current(opens)
        return opens
      }),
    [barRef]
  )
  return (
    <div
      ref={barRef}
      className="sidebar-pages-bar"
      data-contextual-tour-target="sidebar-navigation"
    >
      <PageSwitcher controllerRef={controllerRef} onLand={onLand} hidden={searchOpen} />
      <SidebarSearch
        open={searchOpen}
        inputRef={inputRef}
        onOpenChange={setOpen}
        onBeforePageChange={() => controllerRef.current?.delayNextPage(110)}
      />
    </div>
  )
}

/** Pointer travel that turns a press on the capsule into a drag. */
const DRAG_START_PX = 4

function PageSwitcher({
  controllerRef,
  onLand,
  hidden
}: {
  controllerRef: React.RefObject<SidebarPagesController | null>
  onLand: (page: number) => void
  /** Under the open search field. */
  hidden: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const page = useAppStore((s) => s.sidebarPage)
  const setPage = useAppStore((s) => s.setSidebarPage)
  const dots = usePageDots()
  const drag = useRef<{ x: number; moved: boolean } | null>(null)
  const swallowClick = useRef(false)

  const onPointerDown = (event: React.PointerEvent<HTMLElement>): void => {
    swallowClick.current = false
    const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
    // Only the capsule itself drags; the other tabs are plain buttons.
    if (event.button === 0 && tab?.getAttribute('aria-selected') === 'true') {
      drag.current = { x: event.clientX, moved: false }
    }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLElement>): void => {
    const held = drag.current
    const controller = controllerRef.current
    if (!held || !controller) {
      return
    }
    const travel = event.clientX - held.x
    if (!held.moved) {
      if (Math.abs(travel) < DRAG_START_PX) {
        return
      }
      held.moved = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    held.x = event.clientX
    // One page is the capsule's own step, a third of the track.
    controller.dragBy(travel / (event.currentTarget.clientWidth / 3))
  }
  const endDrag = (): void => {
    const held = drag.current
    drag.current = null
    const controller = controllerRef.current
    if (held?.moved && controller) {
      swallowClick.current = true
      onLand(controller.dragLanding())
    }
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    const index = SIDEBAR_PAGES.indexOf(page)
    const next =
      event.key === 'ArrowRight'
        ? index + 1
        : event.key === 'ArrowLeft'
          ? index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? SIDEBAR_PAGES.length - 1
              : null
    if (next === null || event.metaKey || event.ctrlKey || event.altKey) {
      return
    }
    event.preventDefault()
    const to = sidebarPageAt(next)
    setPage(to)
    event.currentTarget.querySelector<HTMLElement>(`#${sidebarPageTabId(to)}`)?.focus()
  }
  return (
    <div
      data-part="track"
      role="tablist"
      aria-label={t('sidebar.pages.label', 'Sidebar pages')}
      inert={hidden || undefined}
      className="sidebar-pages-track"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <span data-part="capsule" aria-hidden className="sidebar-pages-capsule" />
      <div data-part="tabs" className="sidebar-pages-tabs">
        {SIDEBAR_PAGE_DETAILS.map(({ id }) => (
          <PageTab
            key={id}
            id={id}
            selected={page === id}
            dot={dots[id]}
            onSelect={() => {
              if (!swallowClick.current) {
                setPage(id)
              }
            }}
          />
        ))}
      </div>
      {/* The same tabs in ink, seen only through the capsule. */}
      <div data-part="ink" aria-hidden className="sidebar-pages-tabs sidebar-pages-ink">
        {SIDEBAR_PAGE_DETAILS.map(({ id, icon: Icon, label }) => (
          <span key={id} data-part="tab" className="sidebar-pages-tab">
            <Icon size={16} strokeWidth={1.75} />
            <span data-part="label" className="sidebar-pages-label">
              <span>{label(t)}</span>
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}

function PageTab({
  id,
  selected,
  dot,
  onSelect
}: {
  id: SidebarPage
  selected: boolean
  dot: TabDot
  onSelect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { icon: Icon, label, shortcut } = SIDEBAR_PAGE_DETAILS[SIDEBAR_PAGES.indexOf(id)]!
  const name = label(t)
  const keys = useOptionalShortcutLabel(shortcut)
  const state =
    dot === 'needs-you'
      ? t('sidebar.cardSlot.needsYou', 'Needs you')
      : dot === 'unread'
        ? t('bots.chats.unread', 'Unread')
        : null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="tab"
          id={sidebarPageTabId(id)}
          data-part="tab"
          aria-selected={selected}
          aria-controls={sidebarPagePanelId(id)}
          aria-label={state && !selected ? `${name}, ${state}` : name}
          tabIndex={selected ? 0 : -1}
          className="sidebar-pages-tab"
          onClick={onSelect}
        >
          <span className="relative flex">
            <Icon size={16} strokeWidth={1.75} />
            <span data-part="dot" data-tone={dot ?? undefined} className="sidebar-pages-dot" />
          </span>
          <span data-part="label" className="sidebar-pages-label">
            <span>{name}</span>
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {keys ? `${name} ${keys}` : name}
      </TooltipContent>
    </Tooltip>
  )
}

function usePageDots(): Record<SidebarPage, TabDot> {
  const { snapshot } = usePeople()
  const { groups } = useUnifiedGroups()
  const needsYou = useSidebarBotSignals(selectAnyBotNeedsYou)
  const botUnread = useSidebarBotSignals(selectAnyBotUnread)
  const roomUnread = useMessageCounts((s) => s.rows.size > 0)
  const peopleUnread =
    snapshot.kind === 'ready' && snapshot.contacts.some((contact) => (contact.unreadCount ?? 0) > 0)
  return {
    bots: needsYou ? 'needs-you' : botUnread || roomUnread ? 'unread' : null,
    people: peopleUnread ? 'unread' : null,
    groups: groups.some((group) => group.needsYouCount > 0)
      ? 'needs-you'
      : groups.some((group) => group.unreadCount > 0)
        ? 'unread'
        : null
  }
}
