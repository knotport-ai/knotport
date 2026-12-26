// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StageContext, type WindowStage } from '@/app-shell/stage/stage-context'
import { contrastRatio, mix, type Rgba } from '../../../../shared/color/rgba-contrast'
import type { TabGroupLayoutNode } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { TabGroupHeaderStrip } from './panel/TabGroupHeaderStrip'
import { TabGroupSplitNodeTree } from './TabGroupSplitNodeTree'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create(() => ({
      rightSidebarOpen: false,
      groupsByWorktree: {},
      unifiedTabsByWorktree: {},
      splitLandingGroupIds: {},
      settings: null,
      focusGroup: () => {},
      closeEmptyGroup: () => {},
      setTabGroupSplitRatio: () => {},
      recordFeatureInteraction: () => {}
    }))
  }
})

vi.mock('@dnd-kit/core', () => ({
  useDroppable: () => ({ setNodeRef: () => {} })
}))
vi.mock('@/app-shell/chrome/sidebar-room', () => ({ useSidebarRoom: () => true }))
vi.mock('@/app-shell/chrome/collapsed-sidebar-header-width', () => ({
  useCollapsedSidebarHeaderWidth: () => 0
}))
vi.mock('@/app-shell/appearance/window-backdrop', () => ({ useWindowBackdropActive: () => false }))
vi.mock('@/components/bots/bot-workspace', () => ({ useBotForWorkspace: () => null }))
vi.mock('@/components/editor/file-drop/use-editor-group-file-drop-owner', () => ({
  useEditorGroupFileDropOwner: () => () => {}
}))
vi.mock('@/components/tab-bar/quick-commands/quick-command-editor-presence', () => ({
  useIsQuickCommandEditorOpen: () => false
}))
vi.mock('@/runtime/browser/client-hosting/client-hosted-browser-row-state', () => ({
  useClientHostedBrowserRows: () => []
}))
vi.mock('@/runtime/sync-runtime-graph/graph-sync-scheduler', () => ({
  observeTabGroupBodyGridSize: () => () => {}
}))
vi.mock('../tab-bar/TabBar', () => ({ default: () => <div data-testid="tab-bar" /> }))
vi.mock('./panel/TabGroupStripActions', () => ({ TabGroupStripActions: () => null }))
vi.mock('@/app-shell/stage/StageTabActions', () => ({ StageTabActions: () => null }))
vi.mock('./workspace-model/useTabGroupWorkspaceModel', () => ({
  useTabGroupWorkspaceModel: () => ({
    activeTab: null,
    agentSessionItems: [],
    browserItems: [],
    commands: {
      activateTerminal: () => {},
      activateEditor: () => {},
      activateBrowser: () => {},
      activateAgentSession: () => {},
      closeGroup: () => {},
      closeItem: () => {},
      closeOthers: () => {},
      closeToRight: () => {},
      closeToLeft: () => {},
      newTerminalTab: () => {},
      newTerminalWithShell: () => {},
      newBrowserTab: () => {},
      newSimulatorTab: () => {},
      openEntry: () => {},
      newFileTab: () => {},
      setTabCustomTitle: () => {},
      setTabColor: () => {},
      toggleTerminalPaneExpand: () => {},
      duplicateBrowserTab: () => {},
      closeAllEditorTabsInGroup: () => {},
      makePreviewFilePermanent: () => {},
      pinFile: () => {}
    },
    editorItems: [],
    expandedPaneByTabId: {},
    groupTabs: [],
    tabBarOrder: [],
    terminalTabs: []
  })
}))

const WORKTREE_ID = 'wt-1'

function makeStage(mode: WindowStage['mode'], groupId = 'g-peek'): WindowStage {
  return {
    worktreeId: WORKTREE_ID,
    groupId,
    mode,
    available: 1200,
    inspectorLimit: 1100,
    fits: mode === 'dock',
    rightSidebarOpen: false,
    prefer: () => {}
  }
}

const stripBand = (groupId: string): string | null =>
  document
    .querySelector(`[data-tab-group-strip-id="${groupId}"]`)
    ?.getAttribute('data-tab-strip-band') ?? null

afterEach(() => {
  cleanup()
})

describe('peek-sheet tab strip band', () => {
  it('uses card band inside StageSheet peek and glass band for the primary top-edge group', () => {
    const layout: TabGroupLayoutNode = {
      type: 'split',
      direction: 'horizontal',
      ratio: 0.5,
      first: { type: 'leaf', groupId: 'g-chat' },
      second: { type: 'leaf', groupId: 'g-peek' }
    }
    render(
      <StageContext value={makeStage('peek', 'g-peek')}>
        <TabGroupSplitNodeTree
          layout={layout}
          worktreeId={WORKTREE_ID}
          focusedGroupId="g-peek"
          isWorktreeActive
          isTabDragActive={false}
          hoveredTabInsertion={null}
        />
      </StageContext>
    )

    expect(stripBand('g-chat')).toBe('glass')
    expect(stripBand('g-peek')).toBe('card')
    expect(document.querySelector('[data-stage-peek] [data-tab-strip-band="glass"]')).toBeNull()
  })

  it('uses card band for nested horizontal and vertical splits inside StageSheet peek', () => {
    const layout: TabGroupLayoutNode = {
      type: 'split',
      direction: 'horizontal',
      ratio: 0.5,
      first: { type: 'leaf', groupId: 'g-chat' },
      second: {
        type: 'split',
        direction: 'horizontal',
        ratio: 0.5,
        first: { type: 'leaf', groupId: 'g-peek-left' },
        second: {
          type: 'split',
          direction: 'vertical',
          ratio: 0.5,
          first: { type: 'leaf', groupId: 'g-peek-top-right' },
          second: { type: 'leaf', groupId: 'g-peek-bottom-right' }
        }
      }
    }
    render(
      <StageContext value={makeStage('peek', 'g-peek-left')}>
        <TabGroupSplitNodeTree
          layout={layout}
          worktreeId={WORKTREE_ID}
          focusedGroupId="g-peek-left"
          isWorktreeActive
          isTabDragActive={false}
          hoveredTabInsertion={null}
        />
      </StageContext>
    )

    expect(stripBand('g-chat')).toBe('glass')
    expect(stripBand('g-peek-left')).toBe('card')
    expect(stripBand('g-peek-top-right')).toBe('card')
    expect(stripBand('g-peek-bottom-right')).toBe('card')
    expect(document.querySelector('[data-stage-peek] [data-tab-strip-band="glass"]')).toBeNull()
  })

  it('keeps glass band for non-peek top-edge docked split strips', () => {
    const layout: TabGroupLayoutNode = {
      type: 'split',
      direction: 'horizontal',
      ratio: 0.5,
      first: { type: 'leaf', groupId: 'g-chat' },
      second: { type: 'leaf', groupId: 'g-tool' }
    }
    render(
      <StageContext value={makeStage('dock', 'g-tool')}>
        <TabGroupSplitNodeTree
          layout={layout}
          worktreeId={WORKTREE_ID}
          focusedGroupId="g-tool"
          isWorktreeActive
          isTabDragActive={false}
          hoveredTabInsertion={null}
        />
      </StageContext>
    )

    expect(stripBand('g-chat')).toBe('glass')
    expect(stripBand('g-tool')).toBe('glass')
  })

  it('forces card band on standalone TabGroupHeaderStrip when lifted in peek mode', () => {
    const view = render(
      <StageContext value={makeStage('peek', 'g-peek')}>
        <TabGroupHeaderStrip
          groupId="g-peek"
          worktreeId={WORKTREE_ID}
          isFocused
          hasSplitGroups
          isTopEdge
          stripOnGlass
          reserveClosedExplorerToggleSpace={false}
          reserveCollapsedSidebarHeaderSpace={false}
          hoveredTabInsertion={null}
        />
      </StageContext>
    )
    expect(stripBand('g-peek')).toBe('card')

    view.rerender(
      <StageContext value={makeStage('dock', 'g-peek')}>
        <TabGroupHeaderStrip
          groupId="g-peek"
          worktreeId={WORKTREE_ID}
          isFocused
          hasSplitGroups
          isTopEdge
          stripOnGlass
          reserveClosedExplorerToggleSpace={false}
          reserveCollapsedSidebarHeaderSpace={false}
          hoveredTabInsertion={null}
        />
      </StageContext>
    )
    expect(stripBand('g-peek')).toBe('glass')
  })

  it('keeps card band tint clearly separated from the active tab while preserving inactive text contrast', () => {
    const connectedCss = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/assets/connected-tabs.css'),
      'utf8'
    )
    const stageCss = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/app-shell/stage/stage.css'),
      'utf8'
    )

    const match = connectedCss.match(
      /\[data-tab-strip-band='card'\][\s\S]*?color-mix\(in srgb,\s*var\(--foreground\)\s*(\d+(?:\.\d+)?)%,\s*var\(--tab-surface\)\)/
    )
    expect(match).not.toBeNull()
    const mixPercent = Number(match![1])
    expect(mixPercent).toBeGreaterThanOrEqual(7)

    // Verify light mode (#0a0a0a mixed into #ffffff, inactive text #696969) and dark mode
    // (#f0f0f0 mixed into #161616, inactive text #acacac) keep WCAG AA (>= 4.5:1) for inactive labels
    // and clear channel separation between active tab surface and card strip band.
    const lightSurface: Rgba = [255, 255, 255, 1]
    const lightFg: Rgba = [10, 10, 10, 1]
    const lightInactiveInk: Rgba = [105, 105, 105, 1]
    const lightBand = mix(lightFg, lightSurface, mixPercent)
    expect(lightSurface[0] - lightBand[0]).toBeGreaterThanOrEqual(16)
    expect(contrastRatio(lightBand, lightInactiveInk)).toBeGreaterThanOrEqual(4.5)

    const darkSurface: Rgba = [22, 22, 22, 1]
    const darkFg: Rgba = [240, 240, 240, 1]
    const darkInactiveInk: Rgba = [172, 172, 172, 1]
    const darkBand = mix(darkFg, darkSurface, mixPercent)
    expect(darkBand[0] - darkSurface[0]).toBeGreaterThanOrEqual(14)
    expect(contrastRatio(darkBand, darkInactiveInk)).toBeGreaterThanOrEqual(4.5)

    // Peek browser toolbar matches --shell-card-surface so the connected active tab joins seamlessly.
    expect(stageCss).toMatch(
      /\[data-browser-peek\]\s*\{\s*--pane-header:\s*var\(--shell-card-surface\);/
    )
  })
})
