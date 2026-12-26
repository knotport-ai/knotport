import { useWindowStage } from '@/app-shell/stage/stage-context'
import { StageSheet } from '@/app-shell/stage/StageSheet'
import { dockRatio, CHAT_MIN, TOOL_MIN } from '@/app-shell/stage/spatial-budget'
import type { TabGroupLayoutNode } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { useAppStore } from '../../store/index'
import TabGroupPanel, { type TabGroupPanelTabStrip } from './TabGroupPanel'
import {
  ALL_OUTER_EDGES,
  resolveTabGroupEdgesById,
  type TabGroupEdgeTouch
} from './panel/tab-group-frame'
import type { HoveredTabInsertion } from './drag/tab-insertion'
import { KNOTPORT_LAYOUT_OWNER_IS_MAIN } from '../../../../shared/workspace-layout/layout-owner-switch'
import { setGroupRatioThroughLayoutOwner } from '../../runtime/workspace-layout/commands/tab-group-layout-owner-commands'
import '../browser-pane/host-guest/drag/webview-drag-passthrough'
import { isPersonWorkspaceKey } from '../../../../shared/workspace/identity/person-workspace-key'

import { ResizeHandle } from '../pane-resize/PaneSplitResizeHandle'

function touchesTopEdge(
  node: TabGroupLayoutNode,
  edgesByGroupId: ReadonlyMap<string, TabGroupEdgeTouch>
): boolean {
  return node.type === 'leaf'
    ? edgesByGroupId.get(node.groupId)?.top === true
    : touchesTopEdge(node.first, edgesByGroupId)
}

function SplitNode({
  node,
  nodePath,
  worktreeId,
  focusedGroupId,
  isWorktreeActive,
  hasSplitGroups,
  edgesByGroupId,
  tabStrip,
  markdownAnnotationsEnabled,
  isTabDragActive,
  hoveredTabInsertion,
  inPeekSheet = false
}: {
  node: TabGroupLayoutNode
  nodePath: string
  worktreeId: string
  focusedGroupId?: string
  isWorktreeActive: boolean
  hasSplitGroups: boolean
  edgesByGroupId: ReadonlyMap<string, TabGroupEdgeTouch>
  tabStrip: TabGroupPanelTabStrip
  markdownAnnotationsEnabled: boolean
  isTabDragActive: boolean
  hoveredTabInsertion: HoveredTabInsertion | null
  inPeekSheet?: boolean
}): React.JSX.Element {
  const stage = useWindowStage(worktreeId)
  const setTabGroupSplitRatio = useAppStore((state) => state.setTabGroupSplitRatio)
  const recordFeatureInteraction = useAppStore((state) => state.recordFeatureInteraction)

  // A teammate's workspace puts its viewing row in the window's top bar, so its strips start inside the card.
  const stripsReachWindowBar = !isPersonWorkspaceKey(worktreeId)

  if (node.type === 'leaf') {
    const edges = edgesByGroupId.get(node.groupId) ?? ALL_OUTER_EDGES
    return (
      <TabGroupPanel
        groupId={node.groupId}
        worktreeId={worktreeId}
        isVisible={isWorktreeActive}
        // Retain hidden PTYs/layouts, but grant global terminal shortcuts only to the visible focused group.
        isFocused={isWorktreeActive && node.groupId === focusedGroupId}
        hasSplitGroups={hasSplitGroups}
        isTopEdge={edges.top}
        stripOnGlass={edges.top && stripsReachWindowBar && !inPeekSheet}
        tabStrip={tabStrip}
        markdownAnnotationsEnabled={markdownAnnotationsEnabled}
        reserveClosedExplorerToggleSpace={edges.top && edges.right && stripsReachWindowBar}
        reserveCollapsedSidebarHeaderSpace={edges.top && edges.left && stripsReachWindowBar}
        isTabDragActive={isTabDragActive}
        hoveredTabInsertion={
          hoveredTabInsertion?.groupId === node.groupId ? hoveredTabInsertion : null
        }
      />
    )
  }

  const root = nodePath === ''
  const dock = root && stage?.mode === 'dock'
  const peek = root && stage?.mode === 'peek'
  const parked = root && stage?.mode === 'parked'
  const lifted = peek || parked
  const stack = stage?.mode === 'stack' || (!root && stage?.mode === 'dock')
  const isHorizontal = node.direction === 'horizontal' && !stack
  const ratio =
    dock && isHorizontal
      ? dockRatio(stage.available, node.ratio === 0.5 ? undefined : node.ratio)
      : (node.ratio ?? 0.5)

  return (
    <div
      className="flex flex-1 min-w-0 min-h-0 overflow-hidden"
      style={{ flexDirection: isHorizontal ? 'row' : 'column' }}
    >
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{
          flex: lifted ? 1 : `${ratio} 1 0%`,
          minWidth: dock && isHorizontal ? CHAT_MIN : undefined
        }}
      >
        <SplitNode
          node={node.first}
          nodePath={nodePath.length > 0 ? `${nodePath}.first` : 'first'}
          worktreeId={worktreeId}
          focusedGroupId={focusedGroupId}
          isWorktreeActive={isWorktreeActive}
          hasSplitGroups={hasSplitGroups}
          edgesByGroupId={edgesByGroupId}
          tabStrip={tabStrip}
          markdownAnnotationsEnabled={markdownAnnotationsEnabled}
          isTabDragActive={isTabDragActive}
          hoveredTabInsertion={hoveredTabInsertion}
          inPeekSheet={inPeekSheet}
        />
      </div>
      {lifted ? null : (
        <ResizeHandle
          direction={isHorizontal ? 'horizontal' : 'vertical'}
          // Groups resize from a 1px seam whose grab area reaches past the line.
          gutter
          belowStrip={
            isHorizontal &&
            tabStrip === 'attached' &&
            stripsReachWindowBar &&
            !inPeekSheet &&
            touchesTopEdge(node, edgesByGroupId)
          }
          // Hidden attached strips unmount; re-arm tab-row measurement when the workspace reveals.
          avoidTabRows={isHorizontal && tabStrip === 'attached' && isWorktreeActive}
          layoutKey={node.second}
          onResizeStart={() => recordFeatureInteraction('terminal-panes')}
          onRatioChange={(nextRatio) =>
            KNOTPORT_LAYOUT_OWNER_IS_MAIN
              ? setGroupRatioThroughLayoutOwner(worktreeId, nodePath, nextRatio)
              : setTabGroupSplitRatio(worktreeId, nodePath, nextRatio)
          }
        />
      )}
      <StageSheet
        peek={peek}
        style={{
          flex: `${1 - ratio} 1 0%`,
          display: parked ? 'none' : undefined,
          minWidth: dock && isHorizontal ? TOOL_MIN : undefined
        }}
      >
        <SplitNode
          node={node.second}
          nodePath={nodePath.length > 0 ? `${nodePath}.second` : 'second'}
          worktreeId={worktreeId}
          focusedGroupId={focusedGroupId}
          isWorktreeActive={isWorktreeActive}
          hasSplitGroups={hasSplitGroups}
          edgesByGroupId={edgesByGroupId}
          tabStrip={tabStrip}
          markdownAnnotationsEnabled={markdownAnnotationsEnabled}
          isTabDragActive={isTabDragActive}
          hoveredTabInsertion={hoveredTabInsertion}
          inPeekSheet={inPeekSheet || peek}
        />
      </StageSheet>
    </div>
  )
}

/** Host this chrome-free tree in a sized flex container or panes collapse; the host owns drag scope and outer seams. */
export function TabGroupSplitNodeTree({
  layout,
  worktreeId,
  focusedGroupId,
  isWorktreeActive,
  isTabDragActive,
  hoveredTabInsertion,
  tabStrip = 'attached',
  markdownAnnotationsEnabled = true
}: {
  layout: TabGroupLayoutNode
  worktreeId: string
  focusedGroupId?: string
  isWorktreeActive: boolean
  isTabDragActive: boolean
  hoveredTabInsertion: HoveredTabInsertion | null
  tabStrip?: TabGroupPanelTabStrip
  /** Off for scratch workspaces (the floating panel) whose markdown is not a review surface. */
  markdownAnnotationsEnabled?: boolean
}): React.JSX.Element {
  const hasSplitGroups = layout.type === 'split'
  const edgesByGroupId = resolveTabGroupEdgesById(layout)
  return (
    <SplitNode
      node={layout}
      nodePath=""
      worktreeId={worktreeId}
      focusedGroupId={focusedGroupId}
      isWorktreeActive={isWorktreeActive}
      hasSplitGroups={hasSplitGroups}
      edgesByGroupId={edgesByGroupId}
      tabStrip={tabStrip}
      markdownAnnotationsEnabled={markdownAnnotationsEnabled}
      isTabDragActive={isTabDragActive}
      hoveredTabInsertion={hoveredTabInsertion}
    />
  )
}
