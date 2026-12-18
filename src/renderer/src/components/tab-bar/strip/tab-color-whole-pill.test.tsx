// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { clearPersistedConversationAssociatedTabs } from '@/store/slices/ui/conversation-associated-tabs'
import { findColorableUnifiedTab } from '@/store/terminals/tabs/presentation/renamable-unified-tab'
import { contrastRatio, mix, type Rgba } from '../../../../../shared/color/rgba-contrast'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import BrowserTab from '../browser-tabs/BrowserTab'
import EditorFileTab from '../editor-tabs/EditorFileTab'
import SortableTab from '../terminal-tabs/SortableTab'
import { TAB_COLORS, TabColorPickerRow } from '../terminal-tabs/TabColorPickerRow'
import TabDragPreview from '../../tab-group/drag/TabDragPreview'
import { ChatTabStrip } from './ChatTabStrip'
import { getTabColorAttributes, normalizeTabColor } from './tab-color-style'

const noop = (): void => {}

function parseHexRgba(hex: string): Rgba {
  const clean = hex.replace('#', '')
  const expanded =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean
  const num = Number.parseInt(expanded, 16)
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255, 1]
}

function makeUnifiedTab(overrides: Partial<Tab> & Pick<Tab, 'id' | 'contentType'>): Tab {
  return {
    worktreeId: 'wt-1',
    groupId: 'group-1',
    entityId: overrides.entityId ?? overrides.id,
    label: 'Tab',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 0,
    ...overrides
  }
}

beforeEach(() => {
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('Option B2 whole-tab color fill (0-border + neutral text, no dot)', () => {
  it('renders SortableTab with whole-tab fill attributes, zero border, neutral text, and no color dot', () => {
    const view = render(
      <TooltipProvider>
        <DndContext>
          <SortableTab
            tab={{
              id: 'tab-active',
              worktreeId: 'wt-1',
              title: 'test',
              customTitle: null,
              color: '#3b82f6'
            }}
            agent="codex"
            unifiedTabId="tab-active"
            groupId="group-1"
            tabCount={3}
            hasTabsToRight
            hasTabsToLeft={false}
            isActive
            isPinned={false}
            isExpanded={false}
            onActivate={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToRight={noop}
            onCloseToLeft={noop}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePin={noop}
            onToggleExpand={noop}
            dragData={{
              kind: 'tab',
              worktreeId: 'wt-1',
              groupId: 'group-1',
              unifiedTabId: 'tab-active',
              visibleTabId: 'tab-active',
              tabType: 'agent-session',
              label: 'test',
              color: '#3b82f6'
            }}
          />
          <SortableTab
            tab={{
              id: 'tab-inactive',
              worktreeId: 'wt-1',
              title: 'release',
              customTitle: null,
              color: '#a855f7'
            }}
            agent="claude"
            unifiedTabId="tab-inactive"
            groupId="group-1"
            tabCount={3}
            hasTabsToRight
            hasTabsToLeft
            isActive={false}
            isPinned={false}
            isExpanded={false}
            onActivate={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToRight={noop}
            onCloseToLeft={noop}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePin={noop}
            onToggleExpand={noop}
            dragData={{
              kind: 'tab',
              worktreeId: 'wt-1',
              groupId: 'group-1',
              unifiedTabId: 'tab-inactive',
              visibleTabId: 'tab-inactive',
              tabType: 'agent-session',
              label: 'release',
              color: '#a855f7'
            }}
          />
          <SortableTab
            tab={{
              id: 'tab-plain',
              worktreeId: 'wt-1',
              title: 'Home',
              customTitle: null,
              color: null
            }}
            agent={null}
            unifiedTabId="tab-plain"
            groupId="group-1"
            tabCount={3}
            hasTabsToRight={false}
            hasTabsToLeft
            isActive={false}
            isPinned={false}
            isExpanded={false}
            onActivate={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToRight={noop}
            onCloseToLeft={noop}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePin={noop}
            onToggleExpand={noop}
            dragData={{
              kind: 'tab',
              worktreeId: 'wt-1',
              groupId: 'group-1',
              unifiedTabId: 'tab-plain',
              visibleTabId: 'tab-plain',
              tabType: 'terminal',
              label: 'Home',
              color: null
            }}
          />
        </DndContext>
      </TooltipProvider>
    )

    // Old small colored dot must never be rendered.
    expect(view.container.querySelector('[data-tab-color-dot]')).toBeNull()

    const activeTab = view.container.querySelector<HTMLElement>('[data-tab-id="tab-active"]')!
    expect(activeTab.getAttribute('data-tab-color')).toBe('#3b82f6')
    expect(activeTab.getAttribute('data-active')).toBe('true')
    expect(activeTab.style.getPropertyValue('--tab-color')).toBe('#3b82f6')
    expect(activeTab.className).toContain('border-transparent')
    expect(activeTab.className).toContain('text-tab-active-foreground')

    const inactiveTab = view.container.querySelector<HTMLElement>('[data-tab-id="tab-inactive"]')!
    expect(inactiveTab.getAttribute('data-tab-color')).toBe('#a855f7')
    expect(inactiveTab.getAttribute('data-active')).toBe('false')
    expect(inactiveTab.style.getPropertyValue('--tab-color')).toBe('#a855f7')
    expect(inactiveTab.className).toContain('border-transparent')
    expect(inactiveTab.className).toContain('text-tab-inactive-foreground')

    const plainTab = view.container.querySelector<HTMLElement>('[data-tab-id="tab-plain"]')!
    expect(plainTab.hasAttribute('data-tab-color')).toBe(false)
    expect(plainTab.style.getPropertyValue('--tab-color')).toBe('')
  })

  it('applies Option B2 whole-tab fill to BrowserTab, EditorFileTab, ChatTabStrip, and TabDragPreview without dots', () => {
    const view = render(
      <TooltipProvider>
        <DndContext>
          <BrowserTab
            tab={{
              id: 'browser-1',
              worktreeId: 'wt-1',
              url: 'https://example.com',
              title: 'Docs',
              loading: false,
              faviconUrl: null,
              canGoBack: false,
              canGoForward: false,
              loadError: null,
              createdAt: 0
            }}
            color="#14b8a6"
            isActive
            isPinned={false}
            hasTabsToLeft={false}
            hasTabsToRight={false}
            tabCount={1}
            onActivate={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToLeft={noop}
            onCloseToRight={noop}
            onTogglePin={noop}
            onSetTabColor={noop}
            dragData={{
              kind: 'tab',
              worktreeId: 'wt-1',
              groupId: 'group-1',
              unifiedTabId: 'browser-u1',
              visibleTabId: 'browser-1',
              tabType: 'browser',
              label: 'Docs',
              color: '#14b8a6'
            }}
          />
          <EditorFileTab
            file={{
              id: 'file-1',
              tabId: 'file-u1',
              worktreeId: 'wt-1',
              filePath: '/repo/app.ts',
              relativePath: 'app.ts',
              language: 'typescript',
              isDirty: false,
              mode: 'edit'
            }}
            color="#f97316"
            isActive={false}
            isPinned={false}
            hasTabsToLeft={false}
            hasTabsToRight={false}
            tabCount={1}
            gitStatus="modified"
            onActivate={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToLeft={noop}
            onCloseToRight={noop}
            onCloseAll={noop}
            onTogglePin={noop}
            onSetTabColor={noop}
            dragData={{
              kind: 'tab',
              worktreeId: 'wt-1',
              groupId: 'group-1',
              unifiedTabId: 'file-u1',
              visibleTabId: 'file-1',
              tabType: 'editor',
              label: 'app.ts',
              color: '#f97316'
            }}
          />
          <ChatTabStrip
            label="People"
            tabs={[
              { id: 'dm-1', name: 'Riya', icon: <span />, color: '#ec4899' },
              { id: 'dm-2', name: 'Alex', icon: <span />, color: '#22c55e', associated: true }
            ]}
            availableTabs={[]}
            selected="dm-1"
            onSelect={noop}
            onClose={noop}
            onSetTabColor={noop}
          />
          <TabDragPreview
            drag={{
              kind: 'tab',
              worktreeId: 'wt-1',
              groupId: 'group-1',
              unifiedTabId: 'tab-drag',
              visibleTabId: 'tab-drag',
              tabType: 'agent-session',
              label: 'test',
              color: '#3b82f6'
            }}
          />
        </DndContext>
      </TooltipProvider>
    )

    expect(view.container.querySelector('[data-tab-color-dot]')).toBeNull()

    const browserTab = view.container.querySelector<HTMLElement>('[data-tab-id="browser-1"]')!
    expect(browserTab.getAttribute('data-tab-color')).toBe('#14b8a6')
    expect(browserTab.getAttribute('data-active')).toBe('true')
    expect(browserTab.style.getPropertyValue('--tab-color')).toBe('#14b8a6')
    expect(browserTab.className).toContain('border-transparent')

    const editorTab = view.container.querySelector<HTMLElement>('[data-tab-id="file-u1"]')!
    expect(editorTab.getAttribute('data-tab-color')).toBe('#f97316')
    expect(editorTab.getAttribute('data-active')).toBe('false')
    expect(editorTab.style.getPropertyValue('--tab-color')).toBe('#f97316')
    expect(editorTab.style.getPropertyValue('--tab-status-mixed-ink')).toContain(
      '--tab-decoration-modified'
    )
    expect(editorTab.className).toContain('border-transparent')

    const coloredChatTabs = view.container.querySelectorAll<HTMLElement>(
      '[data-contact-chat-tab-strip] [data-tab-color]'
    )
    expect(coloredChatTabs).toHaveLength(2)
    expect(coloredChatTabs[0]!.getAttribute('data-tab-color')).toBe('#ec4899')
    expect(coloredChatTabs[0]!.getAttribute('data-active')).toBe('true')
    expect(coloredChatTabs[0]!.className).toContain('border-transparent')
    expect(coloredChatTabs[0]!.className).toContain('text-tab-active-foreground')
    expect(coloredChatTabs[1]!.getAttribute('data-tab-color')).toBe('#22c55e')
    expect(coloredChatTabs[1]!.getAttribute('data-active')).toBe('false')
    expect(coloredChatTabs[1]!.className).toContain('border-transparent')
    expect(coloredChatTabs[1]!.className).toContain('text-tab-inactive-foreground')

    const dragPreview = view.container.querySelector<HTMLElement>(
      '[data-testid="tab-drag-preview"]'
    )!
    expect(dragPreview.getAttribute('data-tab-color')).toBe('#3b82f6')
    expect(dragPreview.getAttribute('data-active')).toBe('true')
    expect(dragPreview.style.getPropertyValue('--tab-color')).toBe('#3b82f6')
    expect(dragPreview.className).not.toMatch(/(?:^|\s)(?:border|ring)\b/)
    expect(dragPreview.classList.contains('bg-popover')).toBe(false)
    expect(dragPreview.className).toContain('text-foreground')
    expect(dragPreview.querySelector('.rounded-full')).toBeNull()
  })

  it('normalizes empty color strings and merges base styles safely', () => {
    expect(normalizeTabColor(null)).toBeNull()
    expect(normalizeTabColor('   ')).toBeNull()
    expect(normalizeTabColor(' #3b82f6 ')).toBe('#3b82f6')
    expect(getTabColorAttributes(null, { opacity: 0.5 })).toEqual({ style: { opacity: 0.5 } })
    expect(getTabColorAttributes('#3b82f6', { opacity: 0.5 })).toEqual({
      'data-tab-color': '#3b82f6',
      style: { opacity: 0.5, '--tab-color': '#3b82f6' }
    })
  })

  it('routes color updates to every unified tab type and persists conversation tab colors', () => {
    const unifiedTabsByWorktree: Record<string, Tab[]> = {
      'wt-1': [
        makeUnifiedTab({ id: 'u-term', contentType: 'terminal', entityId: 'term-entity' }),
        makeUnifiedTab({ id: 'u-chat', contentType: 'agent-session' }),
        makeUnifiedTab({ id: 'u-room', contentType: 'room' }),
        makeUnifiedTab({ id: 'u-browser', contentType: 'browser', entityId: 'browser-entity' }),
        makeUnifiedTab({ id: 'u-editor', contentType: 'editor', entityId: 'file-entity' })
      ]
    }
    expect(findColorableUnifiedTab(unifiedTabsByWorktree, 'term-entity')?.id).toBe('u-term')
    expect(findColorableUnifiedTab(unifiedTabsByWorktree, 'u-chat')?.id).toBe('u-chat')
    expect(findColorableUnifiedTab(unifiedTabsByWorktree, 'u-room')?.id).toBe('u-room')
    expect(findColorableUnifiedTab(unifiedTabsByWorktree, 'u-browser')?.id).toBe('u-browser')
    expect(findColorableUnifiedTab(unifiedTabsByWorktree, 'u-editor')?.id).toBe('u-editor')

    act(() => {
      useAppStore.getState().setConversationTabColor('people:acct_1:person_1', '#3b82f6')
    })
    expect(useAppStore.getState().conversationTabColorsByKey['people:acct_1:person_1']).toBe(
      '#3b82f6'
    )
    act(() => {
      useAppStore.getState().setConversationTabColor('people:acct_1:person_1', null)
    })
    expect(
      useAppStore.getState().conversationTabColorsByKey['people:acct_1:person_1']
    ).toBeUndefined()
  })

  it('defines zero-border soft fills in light and dark modes while preserving neutral text contrast for every palette swatch', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')

    // Verify Option B2 rules enforce border-color: transparent and never tint text color.
    const activeRule = css.match(/\[data-tab-color\]\[data-active='true'\]\s*\{([^}]*)\}/)?.[1]
    const inactiveRule = css.match(/\[data-tab-color\]\[data-active='false'\]\s*\{([^}]*)\}/)?.[1]
    const hoverRule = css.match(
      /\[data-tab-color\]\[data-active='false'\]:hover\s*\{([^}]*)\}/
    )?.[1]
    expect(activeRule).toContain('background-color: var(--tab-color-active-bg)')
    expect(activeRule).toContain('border-color: transparent')
    expect(activeRule).not.toMatch(/(^|;\s*)color\s*:/)
    expect(inactiveRule).toContain('background-color: var(--tab-color-inactive-bg)')
    expect(inactiveRule).toContain('border-color: transparent')
    expect(inactiveRule).not.toMatch(/(^|;\s*)color\s*:/)
    expect(hoverRule).toContain('background-color: var(--tab-color-hover-bg)')

    const activeMixes = [...css.matchAll(/--tab-color-active-mix:\s*(\d+)%/g)].map((m) =>
      Number(m[1])
    )
    const inactiveMixes = [...css.matchAll(/--tab-color-inactive-mix:\s*(\d+)%/g)].map((m) =>
      Number(m[1])
    )
    const hoverMixes = [...css.matchAll(/--tab-color-hover-mix:\s*(\d+)%/g)].map((m) =>
      Number(m[1])
    )
    // Expect both :root (light) and .dark values to exist and form a monotonic inactive < hover < active ramp.
    expect(activeMixes).toHaveLength(2)
    expect(inactiveMixes).toHaveLength(2)
    expect(hoverMixes).toHaveLength(2)
    const [lightActiveMix, darkActiveMix] = activeMixes as [number, number]
    const [lightInactiveMix, darkInactiveMix] = inactiveMixes as [number, number]
    const [lightHoverMix, darkHoverMix] = hoverMixes as [number, number]
    expect(lightInactiveMix).toBeLessThan(lightHoverMix)
    expect(lightHoverMix).toBeLessThan(lightActiveMix)
    expect(darkInactiveMix).toBeLessThan(darkHoverMix)
    expect(darkHoverMix).toBeLessThan(darkActiveMix)

    const lightBar = parseHexRgba('#f5f5f5')
    const lightFg = parseHexRgba('#0a0a0a')
    const lightMuted = parseHexRgba('#666666')
    const darkBar = parseHexRgba('#2a2a2a')
    const darkFg = parseHexRgba('#f0f0f0')
    const darkMuted = parseHexRgba('#acacac')

    const nonNullSwatches = TAB_COLORS.filter(
      (entry): entry is (typeof TAB_COLORS)[number] & { value: string } => entry.value !== null
    )
    expect(nonNullSwatches.length).toBeGreaterThanOrEqual(8)

    for (const swatch of nonNullSwatches) {
      const rgb = parseHexRgba(swatch.value)
      const lightActiveFill = mix(rgb, lightBar, lightActiveMix)
      const lightInactiveFill = mix(rgb, lightBar, lightInactiveMix)
      const darkActiveFill = mix(rgb, darkBar, darkActiveMix)
      const darkInactiveFill = mix(rgb, darkBar, darkInactiveMix)

      expect(contrastRatio(lightFg, lightActiveFill)).toBeGreaterThanOrEqual(7)
      expect(contrastRatio(lightMuted, lightInactiveFill)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(darkFg, darkActiveFill)).toBeGreaterThanOrEqual(6)
      expect(contrastRatio(darkMuted, darkInactiveFill)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('supports swatch selection and right overflow chevron paging in TabColorPickerRow', () => {
    const onSelectColor = vi.fn()
    const view = render(
      <ContextMenu open>
        <ContextMenuTrigger asChild>
          <button type="button">Trigger</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <TabColorPickerRow selectedColor="#3b82f6" onSelectColor={onSelectColor} />
        </ContextMenuContent>
      </ContextMenu>
    )

    const track = view.baseElement.querySelector<HTMLDivElement>('[data-tab-color-track]')!
    expect(track).not.toBeNull()

    let scrollLeft = 0
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 240 })
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 160 })
    Object.defineProperty(track, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => {
        scrollLeft = value
      }
    })
    const scrollToMock = vi.fn(({ left }: { left?: number }) => {
      if (typeof left === 'number') {
        scrollLeft = left
        track.dispatchEvent(new Event('scroll'))
      }
    })
    track.scrollTo = scrollToMock as unknown as typeof track.scrollTo

    act(() => {
      track.dispatchEvent(new Event('scroll'))
    })

    const rightArrow = view.baseElement.querySelector<HTMLButtonElement>(
      'button[aria-label="Scroll colors right"]'
    )
    expect(rightArrow).not.toBeNull()
    act(() => {
      fireEvent.click(rightArrow!)
    })
    expect(scrollToMock).toHaveBeenCalled()
    expect(scrollLeft).toBeGreaterThan(0)

    const purpleSwatch = view.baseElement.querySelector<HTMLElement>('[aria-label="Purple"]')!
    expect(purpleSwatch).not.toBeNull()
    act(() => {
      fireEvent.click(purpleSwatch)
    })
    expect(onSelectColor).toHaveBeenCalledWith('#a855f7')
  })
})
