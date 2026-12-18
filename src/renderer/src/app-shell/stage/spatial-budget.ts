import type { TabGroupLayoutNode } from '../../../../shared/workspace-layout/tab-groups/tab-types'

export const CHAT_MIN = 440
export const TOOL_MIN = 640
const REDOCK_MARGIN = 32

export type StagePreference = 'parked' | 'peek' | 'dock' | 'inspector' | 'stack'
export type StageMode = 'parked' | 'inline' | 'peek' | 'dock' | 'stack'

export function hasHorizontalSplit(tree: TabGroupLayoutNode | undefined): boolean {
  return (
    tree?.type === 'split' &&
    (tree.direction === 'horizontal' ||
      hasHorizontalSplit(tree.first) ||
      hasHorizontalSplit(tree.second))
  )
}

/** Only one auxiliary column may consume width, even when restoring a nested layout. */
export function spatialBudget(input: {
  available: number
  horizontal: boolean
  browser: boolean
  savedOpen: boolean
  preference?: StagePreference
  wasNarrow: boolean
}) {
  const { available, horizontal, browser, savedOpen, preference, wasNarrow } = input
  const fits = available >= CHAT_MIN + TOOL_MIN + (wasNarrow ? REDOCK_MARGIN : 0)
  let mode: StageMode = 'inline'
  if (horizontal) {
    if (preference === 'parked') {
      mode = 'parked'
    } else if (preference === 'stack' || (preference === 'inspector' && savedOpen)) {
      mode = 'stack'
    } else if (preference === 'peek' || (browser && (preference !== 'dock' || !fits))) {
      mode = 'peek'
    } else {
      mode = fits ? 'dock' : 'stack'
    }
  }
  return {
    mode,
    fits,
    rightSidebarOpen: savedOpen && mode !== 'dock',
    inspectorLimit: Math.max(0, available - (mode === 'stack' && browser ? TOOL_MIN : CHAT_MIN))
  }
}

export function dockRatio(available: number, ratio?: number): number {
  if (available < CHAT_MIN + TOOL_MIN) {
    return 0.45
  }
  return Math.max(CHAT_MIN / available, Math.min(1 - TOOL_MIN / available, ratio ?? 0.45))
}
