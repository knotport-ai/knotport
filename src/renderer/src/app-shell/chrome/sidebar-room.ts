import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'

// Whether the page is laid out beside the open list. Folding, it takes the list's room at once and the motion plays
// over that layout; opening, the motion plays first and the room is given at the end. So each way has one layout.
let room: boolean | null = null
let folding = false
let motion: ((open: boolean) => boolean) | null = null
let stopStore: (() => void) | null = null
const roomListeners = new Set<() => void>()
const settledListeners = new Set<() => void>()

function setRoom(next: boolean): void {
  if (next !== room) {
    room = next
    for (const listener of roomListeners) {
      listener()
    }
  }
}

function watchStore(): void {
  room = useAppStore.getState().sidebarOpen
  stopStore = useAppStore.subscribe((state, prev) => {
    if (state.sidebarOpen === prev.sidebarOpen) {
      // A page change mid-motion lands on the new page's own layout.
      if (folding && state.activeView !== prev.activeView) {
        settleSidebarFold()
      }
      return
    }
    const moves = state.activeView === prev.activeView && motion?.(state.sidebarOpen) === true
    if (!moves) {
      settleSidebarFold()
      return
    }
    folding = true
    if (!state.sidebarOpen) {
      setRoom(false)
    }
  })
}

function subscribeRoom(listener: () => void): () => void {
  if (roomListeners.size === 0) {
    watchStore()
  }
  roomListeners.add(listener)
  return () => {
    roomListeners.delete(listener)
    if (roomListeners.size === 0) {
      stopStore?.()
      stopStore = null
      room = null
    }
  }
}

function getRoom(): boolean {
  return room ?? useAppStore.getState().sidebarOpen
}

/** For layout only. Behaviour (focus, menus, what is saved) reads the store's `sidebarOpen`. */
export function useSidebarRoom(): boolean {
  return useSyncExternalStore(subscribeRoom, getRoom)
}

/** The shell's motion: told of each toggle, it returns whether it will play one and then settle it. */
export function setSidebarFoldMotion(play: ((open: boolean) => boolean) | null): void {
  motion = play
}

/** The motion is over, or there is none: the layout matches the saved state. */
export function settleSidebarFold(): void {
  const wasFolding = folding
  folding = false
  setRoom(useAppStore.getState().sidebarOpen)
  if (wasFolding) {
    for (const listener of settledListeners) {
      listener()
    }
  }
}

/** While true, boxes on the page are drawn away from where they are laid out. */
export function isSidebarFolding(): boolean {
  return folding
}

export function onSidebarFoldSettled(listener: () => void): () => void {
  settledListeners.add(listener)
  return () => settledListeners.delete(listener)
}
