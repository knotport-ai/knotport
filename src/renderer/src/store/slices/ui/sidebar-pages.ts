import {
  moveSidebarStar,
  normalizeSidebarStars,
  parseSidebarPage,
  removeSidebarStars,
  toggleSidebarStar,
  type SidebarPage,
  type SidebarStarKey
} from '../../../../../shared/sidebar-list/sidebar-pages'
import type { UISliceGet, UISliceSet } from './ui-slice-contract'

const PAGE_STORAGE_KEY = 'knotport:sidebar-page:v1'
const STARS_STORAGE_KEY = 'knotport:sidebar-stars:v1'

export type UISliceSidebarPages = {
  /** Which of Bots, People and Groups the sidebar lists. */
  sidebarPage: SidebarPage
  setSidebarPage: (page: SidebarPage) => void
  /** The favorites grid, in the order they were starred or dragged into. */
  sidebarStars: readonly SidebarStarKey[]
  /** The stars the grid can draw; the rest point at something gone or not loaded. */
  resolvedSidebarStars: readonly SidebarStarKey[]
  setResolvedSidebarStars: (keys: readonly SidebarStarKey[]) => void
  /** False when the grid is full and nothing changed. */
  toggleSidebarStar: (key: SidebarStarKey) => boolean
  removeSidebarStars: (...keys: SidebarStarKey[]) => void
  /** Puts a tile where `target` is. False when nothing moved. */
  moveSidebarStar: (key: SidebarStarKey, target: SidebarStarKey) => boolean
}

function readLocal(key: string): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    return raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}

function writeLocal(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // Storage can be full or off; the choice then lasts until the window closes.
  }
}

export function createUiSidebarPageActions(set: UISliceSet, get: UISliceGet): UISliceSidebarPages {
  const writeStars = (sidebarStars: readonly SidebarStarKey[]): void => {
    set({ sidebarStars })
    writeLocal(STARS_STORAGE_KEY, sidebarStars)
  }
  return {
    sidebarPage: parseSidebarPage(readLocal(PAGE_STORAGE_KEY)),
    setSidebarPage: (sidebarPage) => {
      if (get().sidebarPage !== sidebarPage) {
        set({ sidebarPage })
        writeLocal(PAGE_STORAGE_KEY, sidebarPage)
      }
    },
    sidebarStars: normalizeSidebarStars(readLocal(STARS_STORAGE_KEY)),
    resolvedSidebarStars: [],
    setResolvedSidebarStars: (resolvedSidebarStars) => set({ resolvedSidebarStars }),
    toggleSidebarStar: (key) => {
      const next = toggleSidebarStar(get().sidebarStars, key, get().resolvedSidebarStars)
      if (next) {
        writeStars(next)
      }
      return next !== null
    },
    removeSidebarStars: (...keys) => {
      const next = removeSidebarStars(get().sidebarStars, keys)
      if (next !== get().sidebarStars) {
        writeStars(next)
      }
    },
    moveSidebarStar: (key, target) => {
      const next = moveSidebarStar(get().sidebarStars, key, target, get().resolvedSidebarStars)
      if (next) {
        writeStars(next)
      }
      return next !== null
    }
  }
}
