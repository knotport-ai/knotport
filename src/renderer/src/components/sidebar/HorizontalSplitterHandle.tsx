import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { acquireWebviewsDragPassthrough } from '../browser-pane/host-guest/drag/webview-drag-passthrough'
import {
  SIDEBAR_SECTION_MAX_RATIO,
  SIDEBAR_SECTION_MIN_HEIGHT,
  clampSidebarSectionHeight,
  computeSidebarSectionBounds
} from '../../../../shared/sidebar-people-groups-height'

const KEYBOARD_STEP_PX = 8
const MAX_RATIO_PERCENT = `${SIDEBAR_SECTION_MAX_RATIO * 100}%`

export function getSidebarPaneInlineStyle(
  savedHeight: number | null,
  defaultMaxRatio: number,
  collapsed: boolean,
  fillRemaining = false
): React.CSSProperties | undefined {
  if (collapsed) {
    return undefined
  }
  const minHeight = SIDEBAR_SECTION_MIN_HEIGHT
  if (fillRemaining) {
    return { minHeight }
  }
  if (savedHeight === null) {
    return { minHeight, maxHeight: `${defaultMaxRatio * 100}%` }
  }
  return {
    minHeight,
    height: `${Math.max(minHeight, savedHeight)}px`,
    maxHeight: MAX_RATIO_PERCENT
  }
}

function syncPaneInlineStyle(
  pane: HTMLElement | null,
  savedHeight: number | null,
  defaultMaxRatio: number,
  collapsed: boolean,
  fillRemaining = false
): void {
  if (!pane) {
    return
  }
  const next = getSidebarPaneInlineStyle(savedHeight, defaultMaxRatio, collapsed, fillRemaining)
  pane.style.height = next?.height ? String(next.height) : ''
  pane.style.maxHeight = next?.maxHeight ? String(next.maxHeight) : ''
}

function measureElementHeight(element: HTMLElement | null): number {
  if (!element) {
    return 0
  }
  return element.offsetHeight || element.getBoundingClientRect().height
}

// Search adds a field above the bot rows. Read its floor once per gesture.
function measureBotsMinimum(container: HTMLElement): number | undefined {
  const bots = container.querySelector<HTMLElement>(':scope > [data-sidebar-bots-pane]')
  return bots ? Number.parseFloat(getComputedStyle(bots).minHeight) || undefined : undefined
}

function trySetPointerCapture(target: HTMLElement, pointerId: number): void {
  try {
    target.setPointerCapture?.(pointerId)
  } catch {
    // Synthetic pointer events in unit tests do not register active pointer IDs.
  }
}

function tryReleasePointerCapture(target: HTMLElement, pointerId: number): void {
  try {
    if (target.hasPointerCapture?.(pointerId)) {
      target.releasePointerCapture(pointerId)
    }
  } catch {
    // Ignore when capture already ended or is unsupported.
  }
}

type HorizontalSplitterHandleProps = {
  splitterRef: React.RefObject<HTMLDivElement | null>
  otherSplitterRef: React.RefObject<HTMLDivElement | null>
  containerRef: React.RefObject<HTMLDivElement | null>
  targetPaneRef: React.RefObject<HTMLDivElement | null>
  siblingPaneRef: React.RefObject<HTMLDivElement | null>
  savedHeight: number | null
  defaultMaxRatio: number
  collapsed: boolean
  fillRemaining?: boolean
  onCommitHeight: (height: number | null) => void
  ariaLabel: string
  handleAttr: 'people' | 'groups'
  className?: string
}

/** Draggable horizontal separator for resizing a vertical sidebar pane with pointer capture and double-click reset. */
export function HorizontalSplitterHandle({
  splitterRef,
  otherSplitterRef,
  containerRef,
  targetPaneRef,
  siblingPaneRef,
  savedHeight,
  defaultMaxRatio,
  collapsed,
  fillRemaining = false,
  onCommitHeight,
  ariaLabel,
  handleAttr,
  className
}: HorizontalSplitterHandleProps): React.JSX.Element {
  const dragCleanupRef = useRef<((cancelled?: boolean) => void) | null>(null)
  const [isResizing, setIsResizing] = useState(false)

  useLayoutEffect(() => {
    if (dragCleanupRef.current) {
      return
    }
    syncPaneInlineStyle(
      targetPaneRef.current,
      savedHeight,
      defaultMaxRatio,
      collapsed,
      fillRemaining
    )
  }, [collapsed, defaultMaxRatio, fillRemaining, savedHeight, targetPaneRef])

  useEffect(
    () => () => {
      dragCleanupRef.current?.(true)
    },
    []
  )

  const handleDoubleClick = useCallback(() => {
    dragCleanupRef.current?.(true)
    syncPaneInlineStyle(targetPaneRef.current, null, defaultMaxRatio, collapsed, fillRemaining)
    onCommitHeight(null)
  }, [collapsed, defaultMaxRatio, fillRemaining, onCommitHeight, targetPaneRef])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.detail >= 2 || dragCleanupRef.current) {
        return
      }
      const container = containerRef.current
      const targetPane = targetPaneRef.current
      const splitter = splitterRef.current
      if (!container || !targetPane || !splitter) {
        return
      }
      event.preventDefault()

      const pointerId = event.pointerId
      const startY = event.clientY
      const initialContainerHeight = measureElementHeight(container)
      const splittersHeight =
        measureElementHeight(splitter) + measureElementHeight(otherSplitterRef.current)
      const siblingHeight = measureElementHeight(siblingPaneRef.current)
      const botsMinHeight = measureBotsMinimum(container)
      const startHeight = measureElementHeight(targetPane)
      let draftHeight = startHeight

      setIsResizing(true)
      trySetPointerCapture(splitter, pointerId)
      const releaseWebviewPassthrough = acquireWebviewsDragPassthrough()
      document.body.style.cursor = 'row-resize'
      document.body.style.userSelect = 'none'

      const applyHeight = (clientY: number): void => {
        const liveContainerHeight = measureElementHeight(container) || initialContainerHeight
        const nextHeight = clampSidebarSectionHeight(startHeight + (clientY - startY), {
          containerHeight: liveContainerHeight,
          botsMinHeight,
          siblingHeight,
          totalSplittersHeight: splittersHeight
        })
        draftHeight = nextHeight
        targetPane.style.height = `${nextHeight}px`
        targetPane.style.maxHeight = MAX_RATIO_PERCENT
        splitter.setAttribute('aria-valuenow', String(nextHeight))
      }

      const onPointerMove = (moveEvent: PointerEvent): void => {
        if (moveEvent.pointerId !== pointerId) {
          return
        }
        if (moveEvent.buttons === 0 && event.buttons !== 0) {
          finish(false)
          return
        }
        applyHeight(moveEvent.clientY)
      }

      const onPointerUp = (upEvent: PointerEvent): void => {
        if (upEvent.pointerId !== pointerId) {
          return
        }
        applyHeight(upEvent.clientY)
        finish(false)
      }

      const onPointerCancel = (cancelEvent: PointerEvent): void => {
        if (cancelEvent.pointerId !== pointerId) {
          return
        }
        finish(true)
      }

      let finished = false
      const finish = (cancelled = false): void => {
        if (finished) {
          return
        }
        finished = true
        dragCleanupRef.current = null
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('blur', onBlur)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
        tryReleasePointerCapture(splitter, pointerId)
        releaseWebviewPassthrough()
        setIsResizing(false)

        if (!cancelled && draftHeight !== startHeight) {
          syncPaneInlineStyle(targetPane, draftHeight, defaultMaxRatio, collapsed, fillRemaining)
          onCommitHeight(draftHeight)
          return
        }
        syncPaneInlineStyle(targetPane, savedHeight, defaultMaxRatio, collapsed, fillRemaining)
      }

      const onBlur = (): void => finish(false)

      dragCleanupRef.current = finish
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('blur', onBlur)
    },
    [
      collapsed,
      containerRef,
      defaultMaxRatio,
      fillRemaining,
      onCommitHeight,
      otherSplitterRef,
      savedHeight,
      siblingPaneRef,
      splitterRef,
      targetPaneRef
    ]
  )

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
        return
      }
      const container = containerRef.current
      const targetPane = targetPaneRef.current
      const splitter = splitterRef.current
      if (!container || !targetPane || !splitter) {
        return
      }
      event.preventDefault()
      const currentHeight = measureElementHeight(targetPane)
      const containerHeight = measureElementHeight(container)
      const splittersHeight =
        measureElementHeight(splitter) + measureElementHeight(otherSplitterRef.current)
      const siblingHeight = measureElementHeight(siblingPaneRef.current)
      const delta = event.key === 'ArrowDown' ? KEYBOARD_STEP_PX : -KEYBOARD_STEP_PX
      const nextHeight = clampSidebarSectionHeight(currentHeight + delta, {
        containerHeight,
        botsMinHeight: measureBotsMinimum(container),
        siblingHeight,
        totalSplittersHeight: splittersHeight
      })
      syncPaneInlineStyle(targetPane, nextHeight, defaultMaxRatio, collapsed, fillRemaining)
      splitter.setAttribute('aria-valuenow', String(nextHeight))
      onCommitHeight(nextHeight)
    },
    [
      collapsed,
      containerRef,
      defaultMaxRatio,
      fillRemaining,
      onCommitHeight,
      otherSplitterRef,
      siblingPaneRef,
      splitterRef,
      targetPaneRef
    ]
  )

  const handleFocus = useCallback(() => {
    const container = containerRef.current
    const targetPane = targetPaneRef.current
    const splitter = splitterRef.current
    if (!container || !targetPane || !splitter) {
      return
    }
    const { maxHeight } = computeSidebarSectionBounds({
      containerHeight: measureElementHeight(container),
      botsMinHeight: measureBotsMinimum(container),
      siblingHeight: measureElementHeight(siblingPaneRef.current),
      totalSplittersHeight:
        measureElementHeight(splitter) + measureElementHeight(otherSplitterRef.current)
    })
    splitter.setAttribute('aria-valuemax', String(maxHeight))
    splitter.setAttribute('aria-valuenow', String(measureElementHeight(targetPane)))
  }, [containerRef, otherSplitterRef, siblingPaneRef, splitterRef, targetPaneRef])

  return (
    <div
      ref={splitterRef}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-valuemin={SIDEBAR_SECTION_MIN_HEIGHT}
      aria-valuenow={savedHeight ?? SIDEBAR_SECTION_MIN_HEIGHT}
      aria-label={ariaLabel}
      data-sidebar-people-resize-handle={handleAttr === 'people' ? '' : undefined}
      data-sidebar-groups-resize-handle={handleAttr === 'groups' ? '' : undefined}
      data-resizing={isResizing ? '' : undefined}
      className={cn(
        'group relative flex h-2 shrink-0 cursor-row-resize touch-none items-center select-none outline-none',
        'focus-visible:bg-worktree-sidebar-ring/15',
        isResizing && 'bg-worktree-sidebar-ring/15',
        className
      )}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onFocus={handleFocus}
    >
      <div
        aria-hidden="true"
        className={cn(
          'h-px w-full bg-worktree-sidebar-section-divider transition-colors duration-150',
          'group-hover:bg-worktree-sidebar-ring group-focus-visible:bg-worktree-sidebar-ring',
          isResizing && 'bg-worktree-sidebar-ring'
        )}
      />
    </div>
  )
}
