import React, { useCallback, useLayoutEffect, useRef } from 'react'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useAppStore } from '@/store'
import {
  SIDEBAR_PAGES,
  sidebarPageAt,
  type SidebarPage
} from '../../../../../shared/sidebar-list/sidebar-pages'
import { sidebarPagePanelId, sidebarPageTabId } from './sidebar-page-details'
import { SidebarFavorites } from './SidebarFavorites'
import { SidebarPagesController } from './sidebar-pages-controller'
import { SidebarPagesToolbar } from './SidebarPagesToolbar'
import { usePageSwipe } from './use-page-swipe'
import './sidebar-pages.css'

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/** The sidebar: favorites, one toolbar row, and Bots, People and Groups side by side, one in view at a time. */
export function SidebarPages({
  bots,
  people,
  groups,
  notices
}: Record<SidebarPage, React.ReactNode> & {
  /** What sits between the toolbar and the page. */
  notices?: React.ReactNode
}): React.JSX.Element {
  const page = useAppStore((s) => s.sidebarPage)
  const index = SIDEBAR_PAGES.indexOf(page)
  const barRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<SidebarPagesController | null>(null)
  const firstIndex = useRef(index)

  useLayoutEffect(() => {
    const bar = barRef.current
    const host = hostRef.current
    if (!bar || !host) {
      return
    }
    const controller = new SidebarPagesController(
      bar,
      host,
      firstIndex.current,
      readPrefersReducedMotion
    )
    controllerRef.current = controller
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => controller.resize())
    // The labels' own sizes change with the language and once the font loads.
    for (const element of [
      bar,
      ...bar.querySelectorAll('[data-part="tabs"] [data-part="label"] > span')
    ]) {
      observer?.observe(element)
    }
    return () => {
      observer?.disconnect()
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    // Focus in the page going out of sight moves to its successor's tab.
    const leaving = document.activeElement?.closest('[data-sidebar-page]')
    if (leaving && hostRef.current?.contains(leaving) && leaving.id !== sidebarPagePanelId(page)) {
      document.getElementById(sidebarPageTabId(page))?.focus({ preventScroll: true })
    }
    controllerRef.current?.goTo(index)
  }, [index, page])

  const land = useCallback((landing: number): void => {
    // The same page needs the call too: its half-turned neighbour goes back.
    controllerRef.current?.goTo(landing)
    useAppStore.getState().setSidebarPage(sidebarPageAt(landing))
  }, [])
  usePageSwipe(hostRef, controllerRef, land)

  // ← and → turn the page from anywhere in it, unless the row or field in focus uses them itself.
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const { target } = event
    if (
      step === 0 ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      !(target instanceof Element) ||
      // A menu or popover opened from a row is not in the page.
      !event.currentTarget.contains(target) ||
      target.closest(EDITABLE)
    ) {
      return
    }
    event.preventDefault()
    useAppStore.getState().setSidebarPage(sidebarPageAt(index + step))
  }

  const lists: Record<SidebarPage, React.ReactNode> = { bots, people, groups }
  return (
    <>
      <SidebarFavorites />
      <SidebarPagesToolbar barRef={barRef} controllerRef={controllerRef} onLand={land} />
      {notices}
      <div ref={hostRef} data-sidebar-pages="" className="sidebar-pages-host" onKeyDown={onKeyDown}>
        <div data-part="carousel" className="sidebar-pages-carousel">
          {SIDEBAR_PAGES.map((id) => (
            <section
              key={id}
              id={sidebarPagePanelId(id)}
              role="tabpanel"
              aria-labelledby={sidebarPageTabId(id)}
              data-part="page"
              data-sidebar-page={id}
              inert={id !== page || undefined}
              className="sidebar-page"
            >
              {lists[id]}
            </section>
          ))}
        </div>
      </div>
    </>
  )
}
