import type {
  HistorySwipeDirection,
  HistorySwipeEvent
} from '../../../../shared/history-swipe/history-swipe-events'
import { useAppStore } from '@/store'
import {
  canGoBackWorktreeHistory,
  canGoForwardWorktreeHistory
} from '@/store/slices/ui/workspace-navigation-history'
import { canNavigateWorktreeHistory } from '@/app-shell/chrome/titlebar-worktree-history-controls'
import { selectWorktreeCreationSurfaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import {
  HISTORY_SWIPE_COMMIT_PROGRESS,
  HistorySwipeTracker
} from '@/lib/history-swipe/history-swipe-tracker'
import { isHistorySwipeIgnoredAt } from '@/lib/history-swipe/history-swipe-ignore'

export type HistorySwipeIndicator = {
  direction: HistorySwipeDirection
  /** Nothing to go to that way: the indicator peeks, dimmed, and never arms. */
  disabled: boolean
  /** Past the commit point: lifting now navigates. */
  armed: boolean
  phase: 'tracking' | 'commit' | 'cancel'
  bounds: { left: number; top: number; width: number; height: number }
}

const SIZE = 36
// Resting distance from the column edge once armed; hidden is fully past the edge.
const INSET = 16
const HIDDEN = -(SIZE + 8)
const OVERSHOOT = 10
const DISABLED_REACH = 0.6
const EXIT_MS = 160
const FLICK_HOLD_MS = 140

function canNavigateNow(): boolean {
  const state = useAppStore.getState()
  return (
    document.hasFocus() &&
    canNavigateWorktreeHistory(state) &&
    !selectWorktreeCreationSurfaceShown(state) &&
    !document.body.hasAttribute('data-modal-overlay-open')
  )
}

function canGo(direction: HistorySwipeDirection): boolean {
  const state = useAppStore.getState()
  return direction === 'back' ? canGoBackWorktreeHistory(state) : canGoForwardWorktreeHistory(state)
}

function pageColumnBounds(): HistorySwipeIndicator['bounds'] {
  const rect = document.querySelector('[data-app-page-column]')?.getBoundingClientRect()
  return rect && rect.width > 0 && rect.height > 0
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
}

/**
 * Owns one window's trackpad history swipe: listens to wheel events only while main reports
 * trackpad phases for a focused window, and moves the indicator with a transform per frame.
 */
class HistorySwipeController {
  private readonly tracker = new HistorySwipeTracker()
  private enabled = false
  private armed = false
  private listening = false
  private indicator: HistorySwipeIndicator | null = null
  private element: HTMLElement | null = null
  private progress = 0
  private reducedMotion = false
  private frame = 0
  private hideTimer: number | undefined
  private readonly subscribers = new Set<() => void>()

  readonly subscribe = (callback: () => void): (() => void) => {
    this.subscribers.add(callback)
    return () => this.subscribers.delete(callback)
  }

  readonly getSnapshot = (): HistorySwipeIndicator | null => this.indicator

  readonly attachIndicator = (element: HTMLElement | null): void => {
    this.element = element
    this.paint()
  }

  /** Subscribes to main's phase relay for the life of the overlay. */
  connect(): () => void {
    const unsubscribe = window.api.ui.onHistorySwipeEvent(this.onEvent)
    window.addEventListener('blur', this.clearGesture)
    return () => {
      unsubscribe()
      window.removeEventListener('blur', this.clearGesture)
      this.setEnabled(false)
    }
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) {
      return
    }
    this.enabled = enabled
    window.api.ui.setHistorySwipeEnabled(enabled)
    this.syncListening()
  }

  private readonly onEvent = (event: HistorySwipeEvent): void => {
    switch (event.kind) {
      case 'armed':
        this.armed = event.armed
        this.syncListening()
        return
      case 'begin':
        if (this.listening && canNavigateNow()) {
          this.tracker.begin()
        } else {
          this.tracker.cancel()
        }
        return
      case 'lift':
        this.release(performance.now() - (event.ageMs ?? 0))
        return
      case 'cancel':
        this.abort()
        return
      case 'flick':
        this.flick(event.direction, event.x, event.y)
    }
  }

  private syncListening(): void {
    const listen = this.enabled && this.armed
    if (!listen) {
      this.clearGesture()
    }
    if (listen === this.listening) {
      return
    }
    this.listening = listen
    if (listen) {
      // Bubble phase, so a surface that consumed the wheel (preventDefault) keeps it.
      window.addEventListener('wheel', this.onWheel, { passive: true })
    } else {
      window.removeEventListener('wheel', this.onWheel)
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (!document.hasFocus() || !this.tracker.active) {
      return
    }
    const step = this.tracker.wheel({
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      time: event.timeStamp,
      nonSwipe:
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
        event.defaultPrevented
    })
    if (!step) {
      return
    }
    if (step.kind === 'lock') {
      // The only DOM reads of the gesture: what is under the pointer, and the column's box.
      if (!canNavigateNow() || isHistorySwipeIgnoredAt(event.target, event.deltaX)) {
        this.tracker.ignore()
        return
      }
      this.show(step.direction, !canGo(step.direction))
    }
    this.setProgress(step.progress)
  }

  private show(direction: HistorySwipeDirection, disabled: boolean): void {
    window.clearTimeout(this.hideTimer)
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.progress = 0
    this.publish({
      direction,
      disabled,
      armed: false,
      phase: 'tracking',
      bounds: pageColumnBounds()
    })
  }

  private setProgress(progress: number): void {
    const indicator = this.indicator
    if (!indicator || indicator.phase !== 'tracking') {
      return
    }
    this.progress = progress
    const armed = !indicator.disabled && progress >= HISTORY_SWIPE_COMMIT_PROGRESS
    if (armed !== indicator.armed) {
      this.publish({ ...indicator, armed })
    }
    if (!this.frame) {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        this.paint()
      })
    }
  }

  private release(time: number): void {
    const result = this.tracker.release(time)
    const indicator = this.indicator
    if (!result || !indicator || indicator.phase !== 'tracking') {
      this.abort()
      return
    }
    const commit = result.kind === 'commit' && !indicator.disabled && canNavigateNow()
    this.finish(commit)
    if (commit && canGo(result.direction)) {
      this.navigate(result.direction)
    }
  }

  private flick(direction: HistorySwipeDirection, x: number, y: number): void {
    if (!this.enabled || !canNavigateNow()) {
      return
    }
    const target = document.elementFromPoint(x, y)
    if (isHistorySwipeIgnoredAt(target, direction === 'back' ? -1 : 1)) {
      return
    }
    const available = canGo(direction)
    this.tracker.cancel()
    this.show(direction, !available)
    this.setProgress(HISTORY_SWIPE_COMMIT_PROGRESS)
    if (available) {
      this.navigate(direction)
    }
    // Let the circle appear where a finished swipe would leave it, then exit as a swipe does.
    this.hideTimer = window.setTimeout(() => this.finish(available), FLICK_HOLD_MS)
  }

  private navigate(direction: HistorySwipeDirection): void {
    const store = useAppStore.getState()
    if (direction === 'back') {
      store.goBackWorktree()
    } else {
      store.goForwardWorktree()
    }
  }

  private finish(commit: boolean): void {
    const indicator = this.indicator
    if (!indicator) {
      return
    }
    this.publish({ ...indicator, phase: commit ? 'commit' : 'cancel', armed: commit })
    this.paint()
    window.clearTimeout(this.hideTimer)
    this.hideTimer = window.setTimeout(() => this.publish(null), this.reducedMotion ? 0 : EXIT_MS)
  }

  private readonly clearGesture = (): void => {
    this.tracker.cancel()
    window.clearTimeout(this.hideTimer)
    if (this.indicator) {
      this.publish(null)
    }
  }

  private abort(): void {
    this.tracker.cancel()
    if (this.indicator?.phase === 'tracking') {
      this.finish(false)
    }
  }

  /** Writes the indicator's transform (or, with reduced motion, only its opacity). */
  private paint(): void {
    const element = this.element
    const indicator = this.indicator
    if (!element || !indicator) {
      return
    }
    const reach = Math.min(1, this.progress / HISTORY_SWIPE_COMMIT_PROGRESS)
    const style = element.style
    if (this.reducedMotion) {
      style.transition = 'none'
      style.transform = `translate3d(${indicator.direction === 'back' ? INSET : -INSET}px, -50%, 0)`
      style.opacity =
        indicator.phase === 'tracking'
          ? String(indicator.disabled ? 0.5 : 0.35 + 0.65 * reach)
          : indicator.phase === 'commit'
            ? '1'
            : '0'
      return
    }
    let x: number
    let opacity = 1
    if (indicator.phase === 'cancel') {
      x = HIDDEN
      opacity = 0
    } else if (indicator.disabled) {
      x = HIDDEN + (INSET - HIDDEN) * reach * DISABLED_REACH
    } else {
      const overshoot =
        this.progress > HISTORY_SWIPE_COMMIT_PROGRESS
          ? (OVERSHOOT * (this.progress - HISTORY_SWIPE_COMMIT_PROGRESS)) /
            (1 - HISTORY_SWIPE_COMMIT_PROGRESS)
          : 0
      x = HIDDEN + (INSET - HIDDEN) * reach + overshoot
      if (indicator.phase === 'commit') {
        opacity = 0
      }
    }
    // Only the exit animates; while tracking the circle follows the fingers frame by frame.
    style.transition =
      indicator.phase === 'tracking'
        ? 'none'
        : `transform ${EXIT_MS}ms ease-out, opacity ${EXIT_MS}ms ease-out`
    style.transform = `translate3d(${indicator.direction === 'back' ? x : -x}px, -50%, 0)`
    style.opacity = String(opacity)
  }

  private publish(indicator: HistorySwipeIndicator | null): void {
    this.indicator = indicator
    if (!indicator) {
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.progress = 0
    }
    for (const subscriber of Array.from(this.subscribers)) {
      subscriber()
    }
  }
}

export const historySwipeController = new HistorySwipeController()
