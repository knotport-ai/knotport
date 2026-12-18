import { createContext } from 'react'
import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'

export type SplitMenuRequest = {
  worktreeId: string
  sourceGroupId: string
  splitDirection: 'right' | 'down'
  trigger?: HTMLElement
}
export const SplitMenuContext = createContext<TabSplitTarget | undefined>(undefined)
const menus = new Map<string, (request: SplitMenuRequest) => void>()

export function registerSplitMenu(
  worktreeId: string,
  groupId: string,
  open: (request: SplitMenuRequest) => void
): () => void {
  const key = JSON.stringify([worktreeId, groupId])
  menus.set(key, open)
  return () => {
    if (menus.get(key) === open) {
      menus.delete(key)
    }
  }
}

/** Routing a request to the existing strip must never allocate a group. */
export function requestSplitMenu(request: SplitMenuRequest): boolean {
  const open = menus.get(JSON.stringify([request.worktreeId, request.sourceGroupId]))
  if (!open) {
    return false
  }
  open(request)
  return true
}

export function splitMenuOffsets(request?: SplitMenuRequest): {
  alignOffset: number
  sideOffset: number
} {
  const fallback = { alignOffset: 0, sideOffset: 6 }
  if (!request?.trigger) {
    return fallback
  }
  const source = document.querySelector(
    `[data-tab-group-strip-id="${CSS.escape(request.sourceGroupId)}"] [data-contextual-tour-target="tab-create-menu"]`
  )
  if (!source) {
    return fallback
  }
  const from = source.getBoundingClientRect()
  const to = request.trigger.getBoundingClientRect()
  return { alignOffset: to.right - from.left - 312, sideOffset: to.bottom - from.bottom + 6 }
}
