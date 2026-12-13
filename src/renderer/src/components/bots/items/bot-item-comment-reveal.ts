// Brings a quoted Activity comment into view and focuses it below the sticky header.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { BotItemViewRead } from './use-bot-item-view'
import {
  BOT_ITEM_ACTIVITY_DRAW_EVENT,
  BOT_ITEM_COMMENT_SLOT_ATTRIBUTE
} from './use-bot-item-activity-window'

/** Marks a card so a jump can find it. */
export const BOT_ITEM_COMMENT_ATTRIBUTE = 'data-bot-item-comment-id'
export function revealBotItemComment(root: ParentNode | null | undefined, eventId: string): void {
  const card = (): HTMLElement | null =>
    root?.querySelector<HTMLElement>(`[${BOT_ITEM_COMMENT_ATTRIBUTE}="${CSS.escape(eventId)}"]`) ??
    null
  const drawn = card()
  // Scrolled out of the Activity's drawn rows: its slot draws it first.
  const target =
    drawn ??
    (root
      ?.querySelector(`[${BOT_ITEM_COMMENT_SLOT_ATTRIBUTE}="${CSS.escape(eventId)}"]`)
      ?.dispatchEvent(new CustomEvent(BOT_ITEM_ACTIVITY_DRAW_EVENT, { bubbles: true }))
      ? card()
      : null)
  if (!target) {
    return
  }
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (drawn) {
    target.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  } else {
    // Rows drawn around it take their real heights over the next frames: centred again after each.
    const centre = (frames: number): void => {
      if (target.isConnected) {
        target.scrollIntoView({ block: 'center' })
      }
      if (frames > 0) {
        requestAnimationFrame(() => centre(frames - 1))
      }
    }
    centre(3)
  }
  target.focus({ preventScroll: true })
}

/** Loads earlier pages if needed and scrolls the active Needs you question card below the sticky header on open. */
export function useScrollToInitialBotItemQuestion(
  scrollRef: RefObject<HTMLDivElement | null>,
  questionId: string | undefined,
  view: BotItemViewRead,
  activityMounted: boolean,
  scrollMessageToTop: (element: HTMLElement, edge?: 'start' | 'end', inset?: number) => void
): void {
  const { events, eventsRead, hasEarlier, loadEarlier } = view
  const earliest = events[0]?.id
  const questionUnread =
    eventsRead && questionId !== undefined && !events.some((event) => event.id === questionId)
  useEffect(() => {
    if (questionUnread && hasEarlier) {
      loadEarlier()
    }
  }, [questionUnread, hasEarlier, earliest, loadEarlier])

  const settled = useRef(false)
  useLayoutEffect(() => {
    if (settled.current || !eventsRead || !activityMounted) {
      return
    }
    if (!questionId) {
      settled.current = true
      return
    }
    const target = scrollRef.current?.querySelector<HTMLElement>(
      `[${BOT_ITEM_COMMENT_ATTRIBUTE}="${CSS.escape(questionId)}"]`
    )
    if (!target) {
      if (!hasEarlier) {
        settled.current = true
      }
      return
    }
    settled.current = true
    scrollMessageToTop(target, undefined, 8)
  }, [
    questionId,
    eventsRead,
    activityMounted,
    events.length,
    hasEarlier,
    scrollRef,
    scrollMessageToTop
  ])
}
