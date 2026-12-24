import { useEffect, type RefObject } from 'react'
import { useAppStore } from '@/store/index'

// Slightly past the list's 210ms width transition (sidebar/index.tsx).
const FOLD_MS = 240

function foldMark(frameRef: RefObject<HTMLElement | null>): { set: () => void; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = (): void => {
    clearTimeout(timer)
    frameRef.current?.removeAttribute('data-sidebar-folding')
  }
  return {
    set: () => {
      clearTimeout(timer)
      frameRef.current?.setAttribute('data-sidebar-folding', '')
      timer = setTimeout(clear, FOLD_MS)
    },
    clear
  }
}

/**
 * Marks the shell while the list folds or opens on the same page, so the card's top edge and the tab strip's room for
 * the header move with it (main.css [data-sidebar-folding]). Set outside React, before the fold's first frame; a page
 * change moves the same edges without the motion.
 */
export function useSidebarFoldMotion(frameRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const mark = foldMark(frameRef)
    const unsubscribe = useAppStore.subscribe((state, prev) => {
      if (state.sidebarOpen !== prev.sidebarOpen && state.activeView === prev.activeView) {
        mark.set()
      }
    })
    return () => {
      unsubscribe()
      mark.clear()
    }
  }, [frameRef])
}
