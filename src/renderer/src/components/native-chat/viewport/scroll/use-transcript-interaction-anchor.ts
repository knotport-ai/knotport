import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { glideOffsetOf } from '../../../conversations/delete-motion/transcript-glide'

const PANE = '[data-native-chat-root], [data-bot-item-focus-home]'
const ROW = '[data-native-chat-row-key], [data-bot-item-activity-slot], [data-contact-message]'

/** The browser clamps scrollTop before a resize callback when a dock or row gets shorter.
 * Reserve just the missing scroll range. Subsequent growth consumes that room first. */
function requiredEndRoom(target: number, height: number, content: number): number {
  return Math.max(0, Math.ceil(target + height - content))
}

/** Content that must stay in view below the viewport top for a position to be worth holding. */
const MIN_VISIBLE_PX = 96

function minVisible(height: number): number {
  return Math.min(height, MIN_VISIBLE_PX)
}

/** Reserved room never stands in for the transcript: past this offset the reader sees only padding. */
function insideContent(target: number, height: number, content: number): boolean {
  return target <= Math.max(0, content - minVisible(height))
}

/** Where the row rests: a neighbor closing a deleted message's gap is still drawn off its place. */
function restingTop(row: Element): number {
  return row.getBoundingClientRect().top - glideOffsetOf(row)
}

/** Reads null once the bookmarked row unmounts, because the old offset no longer describes it. */
function bookmark(scroller: HTMLElement, offset = scroller.scrollTop) {
  const top = scroller.getBoundingClientRect().top
  const row = Array.from(scroller.querySelectorAll(ROW)).find(
    (node) => node.getBoundingClientRect().bottom > top
  )
  const start = row && restingTop(row) + scroller.scrollTop - offset
  return () => {
    if (!row || start === undefined) {
      return offset
    }
    return scroller.contains(row) ? scroller.scrollTop + restingTop(row) - start : null
  }
}

/** Capture before React folds an option or swaps out a prompt. Keep navigation and
 * reader gestures authoritative, even while a disclosure is still animating. */
export function useTranscriptInteractionAnchor(
  scrollRef: RefObject<HTMLDivElement | null>,
  key?: string,
  visible = true,
  followingRef?: RefObject<boolean>
) {
  const active = useRef<{
    restore: () => boolean
    release: () => void
    endRoom: () => number
  } | null>(null)
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const pane = scroller?.closest(PANE)
    if (!visible || !scroller || !pane) {
      return
    }
    let read: (() => number | null) | null = null
    let room = 0
    let timeout = 0
    let height = scroller.clientHeight
    let paneHeight = pane.clientHeight
    let offset = scroller.scrollTop
    const contentHeight = () => scroller.scrollHeight - room
    let content = contentHeight()
    // Kept by the observer below, so a scroll compares numbers instead of laying out the rows it just brought in.
    let measured = { height, content }
    const measure = () => {
      measured = { height: scroller.clientHeight, content: contentHeight() }
    }
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    sizes?.observe(scroller)
    if (scroller.firstElementChild) {
      sizes?.observe(scroller.firstElementChild)
    }
    const stop = () => {
      window.clearTimeout(timeout)
      mutations.disconnect()
      read = null
    }
    const setRoom = (px: number) => {
      if (px === room) {
        return
      }
      room = px
      scroller.style.paddingBottom = px ? `${px}px` : ''
    }
    const observe = () => {
      offset = scroller.scrollTop
      content = contentHeight()
    }
    const release = () => {
      stop()
      setRoom(0)
      height = scroller.clientHeight
      observe()
    }
    const trim = () => {
      if (!room || !scroller.clientHeight) {
        return
      }
      if (insideContent(scroller.scrollTop, scroller.clientHeight, contentHeight())) {
        setRoom(requiredEndRoom(scroller.scrollTop, scroller.clientHeight, contentHeight()))
      } else {
        release()
      }
    }
    const restore = () => {
      if (followingRef?.current) {
        release()
        return false
      }
      const dockResized =
        offset > 0 &&
        height > 0 &&
        height !== scroller.clientHeight &&
        paneHeight === pane.clientHeight
      height = scroller.clientHeight
      paneHeight = pane.clientHeight
      if (!height) {
        return false
      }
      if (!read && !dockResized) {
        trim()
        observe()
        return false
      }
      const position = read ? read() : offset
      const target = Math.max(0, position ?? 0)
      // Let the browser clamp to the content end when the held position is gone.
      if (position === null || !insideContent(target, height, contentHeight())) {
        release()
        return false
      }
      // Reserve the entire pending contraction up front. The browser samples
      // CSS height transitions before animation frames and resize observers.
      const step = pane.querySelector<HTMLElement>('[data-native-chat-dock-animating]')
      const remaining = step?.style.height.endsWith('px')
        ? Math.max(0, step.offsetHeight - Number.parseFloat(step.style.height))
        : 0
      // Padding taller than the scroller would stretch it, and each pass would then reserve more.
      setRoom(
        Math.min(
          requiredEndRoom(target, height + remaining, contentHeight()),
          height - minVisible(height)
        )
      )
      if (Math.abs(scroller.scrollTop - target) > 0.5) {
        scroller.scrollTop = target
      }
      observe()
      // Its own padding is no change to restore from: in a chat about as tall as its pane the room
      // changes the measured content, so answering it would never settle and would hang the page.
      mutations.takeRecords()
      return true
    }
    // A child can commit without rendering the list. Correct a clamp before the
    // virtualizer observes the new range, then reconcile its measured rows on resize.
    const mutations = new MutationObserver(restore)
    const capture = (event: Event) => {
      if (followingRef?.current) {
        return
      }
      const target = event.target
      if (!(target instanceof Element) || target.closest(PANE) !== pane) {
        return
      }
      // Rail, find and Jump to latest deliberately choose another reading position.
      if (
        !scroller.contains(target) &&
        !target.closest('[data-native-chat-dock],[data-composer-field]')
      ) {
        if (target.closest('[data-native-chat-jump-latest]')) {
          release()
        } else {
          stop()
        }
        return
      }
      if (
        event instanceof KeyboardEvent &&
        ['PageUp', 'PageDown', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) &&
        scroller.contains(target)
      ) {
        stop()
        return
      }
      if (
        event instanceof KeyboardEvent &&
        !['Enter', ' ', 'Escape'].includes(event.key) &&
        !/^[1-9]$/.test(event.key)
      ) {
        return
      }
      if (
        !target.closest(
          'button,summary,[role="button"],input,textarea,[contenteditable=true],[data-native-chat-question-card]'
        ) ||
        !scroller.clientHeight
      ) {
        return
      }
      hold(scroller.scrollTop)
    }
    const hold = (top: number) => {
      stop()
      read = bookmark(scroller, top)
      mutations.observe(pane, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style', 'hidden', 'class']
      })
      // Includes delayed single-choice advance and the resulting disclosure animation.
      timeout = window.setTimeout(() => {
        stop()
        trim()
      }, 600)
    }
    // Review and queue controls can arrive or disappear without a local click.
    // The browser may have clamped already, so use the last observed offset.
    const dockChanges = new MutationObserver(() => {
      if (
        !followingRef?.current &&
        !read &&
        offset > 0 &&
        scroller.clientHeight !== height &&
        pane.clientHeight === paneHeight
      ) {
        // A fold larger than the dock's change moved the reader, so the last offset is stale.
        if (content - contentHeight() > Math.abs(scroller.clientHeight - height)) {
          height = scroller.clientHeight
          trim()
          observe()
          return
        }
        hold(offset)
        restore()
      }
    })
    const dock = pane.querySelector('[data-native-chat-dock]')
    if (dock) {
      dockChanges.observe(dock, { childList: true, subtree: true })
    }
    const controller = new AbortController()
    const options = { capture: true, passive: true, signal: controller.signal }
    for (const event of ['click', 'keydown', 'beforeinput']) {
      pane.addEventListener(event, capture, options)
    }
    for (const event of ['wheel', 'touchmove', 'pointerdown']) {
      scroller.addEventListener(event, stop, options)
    }
    scroller.addEventListener(
      'scroll',
      (event) => {
        if (event.target !== scroller) {
          return
        }
        // CSS height transitions clamp during animation sampling, before resize delivery.
        if (read && height !== scroller.clientHeight) {
          restore()
        }
        if (!read) {
          if (!sizes) {
            measure()
          }
          if (height === measured.height) {
            offset = scroller.scrollTop
            content = measured.content
            trim()
          }
        }
      },
      options
    )
    active.current = { restore, release, endRoom: () => room }
    return () => {
      dockChanges.disconnect()
      sizes?.disconnect()
      controller.abort()
      release()
      active.current = null
    }
  }, [scrollRef, key, visible, followingRef])
  const preserve = useCallback(() => active.current?.restore() ?? false, [])
  const reset = useCallback(() => active.current?.release(), [])
  const endRoom = useCallback(() => active.current?.endRoom() ?? 0, [])
  return { preserve, reset, endRoom }
}
