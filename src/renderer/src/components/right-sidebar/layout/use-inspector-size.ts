import { useContext } from 'react'
import { StageContext } from '@/app-shell/stage/stage-context'
import { useWindowWidth } from './use-window-width'
import { computeMaxRightSidebarPanelWidth, RIGHT_SIDEBAR_MIN_WIDTH } from './right-sidebar-width'

export function useInspectorSize(width: number, activityBar: number) {
  const stage = useContext(StageContext)
  const limit = stage && stage.mode !== 'inline' ? stage.inspectorLimit - activityBar : Infinity
  const maxWidth = Math.max(
    RIGHT_SIDEBAR_MIN_WIDTH,
    Math.min(limit, computeMaxRightSidebarPanelWidth(useWindowWidth(), activityBar))
  )
  return {
    maxWidth,
    renderedRightSidebarWidth: Math.min(maxWidth, Math.max(RIGHT_SIDEBAR_MIN_WIDTH, width))
  }
}
