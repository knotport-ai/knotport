// Gives new transcript messages their entrance: sent text leaves the composer, incoming bubbles
// rise a little, and the messages above slide up to make room.
import { useLayoutEffect, useRef } from 'react'
import { motionEasing, playFromFirstFrame, prefersReducedMotion } from '@/lib/motion/motion-tokens'
import { flyMessageFromComposer } from './message-flight'
import { takeSendOrigin } from './send-origin'

const ARRIVE_MS = 280
const MAKE_ROOM_MS = 360
const MAX_SLIDE_PX = 320
/** More than this at once is a catch-up load rather than a conversation. */
const MAX_LIVE_MESSAGES = 3
const LIVE_WINDOW_MS = 30_000
const COLUMN = '[data-native-chat-transcript-column], [data-private-transcript-column]'

export type TranscriptMotionMessage = {
  id: string
  createdAt: string
  body: string
  isOwn: boolean
  /**
   * Another component animates this message, so it gets no flight or arrival here and any under way
   * ends at once. While one is new, the transcript does not slide to make room either.
   */
  selfAnimated?: boolean
}

/** The messages added after the last one already on screen, or none for history and other chats. */
export function liveMessages(
  previousLastId: string | null,
  messages: readonly TranscriptMotionMessage[],
  nowMs: number
): readonly TranscriptMotionMessage[] {
  const newest = messages.at(-1)
  if (!newest || newest.id === previousLastId) {
    return []
  }
  const previousIndex =
    previousLastId === null ? -1 : messages.findLastIndex((entry) => entry.id === previousLastId)
  if (previousLastId !== null && previousIndex < 0) {
    return []
  }
  const added = messages.slice(previousIndex + 1)
  if (added.length > MAX_LIVE_MESSAGES) {
    return []
  }
  // An empty chat cannot tell its first message from a history load, except when it was just sent.
  return added.filter(
    (entry) =>
      (previousLastId !== null || entry.isOwn) &&
      nowMs - Date.parse(entry.createdAt) < LIVE_WINDOW_MS
  )
}

function currentShift(column: HTMLElement): number {
  const transform = getComputedStyle(column).transform
  return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0
}

function findRow(viewport: HTMLElement, id: string): HTMLElement | null {
  return viewport.querySelector<HTMLElement>(
    `[data-contact-message="${CSS.escape(id)}"], [data-private-message="${CSS.escape(id)}"]`
  )
}

function arrive(row: HTMLElement, isOwn: boolean): (() => void) | null {
  if (row.hasAttribute('data-voice-note-row') || typeof row.animate !== 'function') {
    return null
  }
  // A bot's reply takes over from its Working row, whose avatar and name must hold still.
  const target =
    row.dataset.nativeChatMessageAuthor === 'agent'
      ? (row.querySelector<HTMLElement>('[data-message-content]') ?? row)
      : row
  const transformOrigin = isOwn ? '100% 100%' : '0 100%'
  const motion = target.animate(
    [
      { opacity: 0, transform: 'translateY(8px) scale(0.97)', transformOrigin },
      { opacity: 1, transform: 'none', transformOrigin }
    ],
    { duration: ARRIVE_MS, easing: motionEasing('--ease-out-strong') }
  )
  playFromFirstFrame(motion)
  return () => motion.cancel()
}

export function useTranscriptMessageMotion({
  scrollRef,
  followingRef,
  messages,
  threadKey
}: {
  scrollRef: React.RefObject<HTMLElement | null>
  followingRef: React.RefObject<boolean>
  messages: readonly TranscriptMotionMessage[]
  threadKey: string
}): void {
  const seen = useRef<{ threadKey: string; lastId: string | null } | null>(null)
  /** Every message this thread has shown. One that returns, as after a failed delete, is not new. */
  const shown = useRef(new Set<string>())
  const height = useRef(0)
  const slide = useRef<Animation | null>(null)
  /** Ends a message's flight or arrival early, by message id. */
  const entrances = useRef(new Map<string, () => void>())

  useLayoutEffect(() => {
    const viewport = scrollRef.current
    const column = viewport?.querySelector<HTMLElement>(COLUMN) ?? null
    const previous = seen.current
    const previousHeight = height.current
    seen.current = { threadKey, lastId: messages.at(-1)?.id ?? null }
    height.current = column?.offsetHeight ?? 0
    const known = previous?.threadKey === threadKey ? shown.current : new Set<string>()
    shown.current = new Set([...known, ...messages.map((entry) => entry.id)])
    if (previous?.threadKey !== threadKey) {
      return
    }
    for (const entry of messages) {
      if (entry.selfAnimated) {
        entrances.current.get(entry.id)?.()
        entrances.current.delete(entry.id)
      }
    }
    const live = liveMessages(previous.lastId, messages, Date.now()).filter(
      (entry) => !known.has(entry.id)
    )
    const yielded = live.filter((entry) => entry.selfAnimated)
    for (const entry of yielded) {
      if (entry.isOwn) {
        // Left unclaimed, it could launch a later message with the same words.
        takeSendOrigin(entry.body)
      }
    }
    if (yielded.length > 0) {
      slide.current?.cancel()
    }
    const added = live.filter((entry) => !entry.selfAnimated)
    if (
      !viewport ||
      !column ||
      added.length === 0 ||
      viewport.clientHeight === 0 ||
      typeof column.animate !== 'function' ||
      prefersReducedMotion()
    ) {
      return
    }

    const growth = height.current - previousHeight
    const start = currentShift(column) + growth
    if (yielded.length === 0 && followingRef.current && growth > 0 && start <= MAX_SLIDE_PX) {
      // Moving the column down would lengthen the scroll range and set scroll following off.
      const frame = column.parentElement
      frame?.style.setProperty('overflow-y', 'clip')
      const motion = column.animate(
        [{ transform: `translateY(${start}px)` }, { transform: 'translateY(0)' }],
        { duration: MAKE_ROOM_MS, easing: motionEasing('--ease-out-strong') }
      )
      slide.current?.cancel()
      slide.current = motion
      const release = (): void => {
        if (slide.current === motion) {
          slide.current = null
          frame?.style.removeProperty('overflow-y')
        }
      }
      playFromFirstFrame(motion).finished.then(release, release)
    }

    const enter = (entry: TranscriptMotionMessage): boolean => {
      const row = findRow(viewport, entry.id)
      if (!row) {
        return false
      }
      const bubble = row.querySelector<HTMLElement>('[data-chat-bubble]')
      const origin = entry.isOwn && bubble ? takeSendOrigin(entry.body) : null
      const flight =
        origin && bubble
          ? flyMessageFromComposer(bubble, origin, (rect) => rect.top - currentShift(column))
          : null
      const end = flight ?? arrive(row, entry.isOwn)
      if (end) {
        entrances.current.set(entry.id, end)
      }
      return true
    }
    for (const entry of added) {
      if (!enter(entry)) {
        // A windowed transcript can mount the row one pass later, still before the next paint.
        requestAnimationFrame(() => enter(entry))
      }
    }
  }, [followingRef, messages, scrollRef, threadKey])

  useLayoutEffect(() => {
    const column = scrollRef.current?.querySelector<HTMLElement>(COLUMN)
    if (!column || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => {
      height.current = column.offsetHeight
    })
    observer.observe(column)
    return () => observer.disconnect()
  }, [scrollRef, threadKey])

  useLayoutEffect(() => {
    const active = entrances.current
    return () => {
      for (const end of active.values()) {
        end()
      }
      active.clear()
      slide.current?.cancel()
    }
  }, [threadKey])
}
