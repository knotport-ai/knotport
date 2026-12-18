import { createContext, useContext } from 'react'
import type { StageMode, StagePreference } from './spatial-budget'

export type WindowStage = {
  worktreeId: string | null
  groupId?: string
  mode: StageMode
  available: number
  inspectorLimit: number
  fits: boolean
  rightSidebarOpen: boolean
  externalHost?: HTMLDivElement | null
  setExternalHost?: (node: HTMLDivElement | null) => void
  prefer: (next: StagePreference) => void
}
export const StageContext = createContext<WindowStage | null>(null)

export function useWindowStage(worktreeId: string): WindowStage | null {
  const stage = useContext(StageContext)
  return stage?.worktreeId === worktreeId ? stage : null
}
