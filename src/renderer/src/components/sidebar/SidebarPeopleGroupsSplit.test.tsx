// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { SidebarGroupsSection } from '@/components/bots/SidebarGroupsSection'
import { SidebarPeopleSection } from '@/components/people/SidebarPeopleSection'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { FixturePeople, fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import { createWebUiApi } from '@/web/preload-api/preferences/web-ui-api'
import { readLocalWebUIState } from '@/web/preload-api/preferences/web-ui-state'
import { UI_STORAGE_KEY } from '@/web/preload-api/web-storage'
import { BOTS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { SidebarPeopleGroupsSplit } from './SidebarPeopleGroupsSplit'

function setBoxHeight(element: HTMLElement, height: number): void {
  Object.defineProperty(element, 'offsetHeight', {
    configurable: true,
    value: height
  })
  const rect: DOMRect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 280,
    bottom: height,
    width: 280,
    height,
    toJSON: () => ({})
  }
  element.getBoundingClientRect = () => rect
}

function renderSplit({
  containerHeight = 700,
  peopleHeight = 200,
  groupsHeight = 120,
  splitterHeight = 8
}: {
  containerHeight?: number
  peopleHeight?: number
  groupsHeight?: number
  splitterHeight?: number
} = {}) {
  const result = render(
    <SidebarPeopleGroupsSplit
      people={<div data-testid="people-content">People</div>}
      groups={<div data-testid="groups-content">Create a group with people or bots</div>}
      bots={<div data-testid="bots-content">Bots</div>}
    />
  )
  const split = result.container.querySelector<HTMLElement>('[data-sidebar-people-groups-split]')!
  const peoplePane = result.container.querySelector<HTMLElement>('[data-sidebar-people-pane]')!
  const groupsPane = result.container.querySelector<HTMLElement>('[data-sidebar-groups-pane]')!
  const peopleSeparator = result.container.querySelector<HTMLElement>(
    '[data-sidebar-people-resize-handle]'
  )
  const groupsSeparator = result.container.querySelector<HTMLElement>(
    '[data-sidebar-groups-resize-handle]'
  )
  setBoxHeight(split, containerHeight)
  setBoxHeight(peoplePane, peopleHeight)
  setBoxHeight(groupsPane, groupsHeight)
  if (peopleSeparator) {
    setBoxHeight(peopleSeparator, splitterHeight)
  }
  if (groupsSeparator) {
    setBoxHeight(groupsSeparator, splitterHeight)
  }
  return {
    ...result,
    split,
    peoplePane,
    groupsPane,
    peopleSeparator: peopleSeparator!,
    groupsSeparator: groupsSeparator!
  }
}

function dragSeparator(separator: HTMLElement, fromY: number, toY: number, pointerId = 1): void {
  fireEvent.pointerDown(separator, { button: 0, buttons: 1, clientY: fromY, pointerId })
  fireEvent.pointerMove(window, { buttons: 1, clientY: toY, pointerId })
  fireEvent.pointerUp(window, { buttons: 0, clientY: toY, pointerId })
}

describe('SidebarPeopleGroupsSplit', () => {
  beforeEach(() => {
    window.localStorage.clear()
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { ui: createWebUiApi() }
    })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('renders two horizontal separators even when Groups only shows the empty hint', () => {
    const { peopleSeparator, groupsSeparator } = renderSplit()

    expect(screen.getAllByRole('separator')).toHaveLength(2)
    expect(peopleSeparator.getAttribute('aria-orientation')).toBe('horizontal')
    expect(groupsSeparator.getAttribute('aria-orientation')).toBe('horizontal')
  })

  it('clamps People and Groups pointer drags between 96px and max available height', () => {
    // container=700, splitters=16, botsMin=96 => max = min(490, 700 - 16 - sibling - 96)
    const { peoplePane, groupsPane, peopleSeparator, groupsSeparator } = renderSplit({
      containerHeight: 700,
      peopleHeight: 200,
      groupsHeight: 120,
      splitterHeight: 8
    })
    const peopleCapture = vi.fn()
    const groupsCapture = vi.fn()
    peopleSeparator.setPointerCapture = peopleCapture
    groupsSeparator.setPointerCapture = groupsCapture

    // Drag People in-bounds: 200 -> 260
    dragSeparator(peopleSeparator, 200, 260, 1)
    expect(peopleCapture).toHaveBeenCalledWith(1)
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(260)
    expect(peoplePane.style.height).toBe('260px')
    expect(peoplePane.style.maxHeight).toBe('70%')

    // Drag People past max (min(490, 700 - 16 - 120 - 96 = 468) = 468)
    setBoxHeight(peoplePane, 260)
    dragSeparator(peopleSeparator, 260, 620, 2)
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(468)

    // Drag People below 96px min
    setBoxHeight(peoplePane, 468)
    dragSeparator(peopleSeparator, 468, 10, 3)
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(96)
    expect(peoplePane.style.height).toBe('96px')

    // Drag Groups in-bounds: 120 -> 220 (with people=96)
    setBoxHeight(peoplePane, 96)
    dragSeparator(groupsSeparator, 200, 300, 4)
    expect(groupsCapture).toHaveBeenCalledWith(4)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(220)
    expect(groupsPane.style.height).toBe('220px')
    expect(groupsPane.style.maxHeight).toBe('70%')

    // Drag Groups past 70% of 700 (490px; remaining space is 700 - 16 - 96 - 96 = 492)
    setBoxHeight(groupsPane, 220)
    dragSeparator(groupsSeparator, 300, 700, 5)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(490)

    // Drag Groups below 96px min
    setBoxHeight(groupsPane, 490)
    dragSeparator(groupsSeparator, 570, 40, 6)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(96)
  })

  it('keeps the header above a full row when restoring undersized panes', () => {
    window.localStorage.setItem(
      UI_STORAGE_KEY,
      JSON.stringify({ sidebarPeopleHeight: 24, sidebarGroupsHeight: 80, sidebarBotsHeight: 88 })
    )
    useAppStore.getState().hydratePersistedUI(readLocalWebUIState(), 'sync')
    const state = useAppStore.getState()
    expect(state.sidebarPeopleHeight).toBe(96)
    expect(state.sidebarGroupsHeight).toBe(96)
    expect(state.sidebarBotsHeight).toBe(105)

    const { container } = render(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <FixturePeople snapshot={readySnapshot(fixtureContacts(1))}>
            <SidebarPeopleGroupsSplit
              people={<SidebarPeopleSection />}
              groups={<SidebarGroupsSection onOpenGroup={vi.fn()} />}
              bots={<SidebarBotsSection onOpenBot={vi.fn()} />}
            />
          </FixturePeople>
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
    for (const key of ['people', 'groups', 'bots']) {
      const pane = container.querySelector<HTMLElement>(`[data-sidebar-${key}-pane]`)!
      const header = pane.querySelector<HTMLElement>(`[data-sidebar-section-header="${key}"]`)!
      const list = pane.querySelector<HTMLElement>(`[data-bot-sidebar-list="${key}"]`)!
      expect(header.parentElement?.classList.contains('flex-col')).toBe(true)
      expect(Array.from(header.classList)).toEqual(
        expect.arrayContaining(['shrink-0', 'mt-2', 'h-8'])
      )
      // People anchors Requests to a non-shrinking wrapper around the entire header.
      const headerRow = key === 'people' ? header.parentElement! : header
      expect(headerRow.classList.contains('shrink-0')).toBe(true)
      expect(headerRow.parentElement?.classList.contains('flex-col')).toBe(true)
      expect(headerRow.nextElementSibling?.contains(list)).toBe(true)
      expect(Array.from(list.classList)).toEqual(
        expect.arrayContaining(['min-h-0', 'overflow-y-auto'])
      )
      expect(list.className).not.toMatch(/(?:^| )(-mt-|absolute|sticky)/)
      const viewport = Number.parseFloat(pane.style.minHeight) - 8 - 32
      expect(viewport - 4).toBeGreaterThanOrEqual(52)
    }
  })

  it('reserves the search field and one bot row during keyboard resizing', () => {
    const { split, groupsSeparator } = renderSplit({ containerHeight: 475 })
    const bots = split.lastElementChild!
    bots.setAttribute('data-sidebar-bots-pane', '')
    bots.setAttribute('style', 'min-height: 134px')
    fireEvent.keyDown(groupsSeparator, { key: 'ArrowDown' })
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(125)
  })

  it('keeps all pane floors in a split shorter than their combined height', () => {
    const { peoplePane, groupsPane, peopleSeparator, groupsSeparator } = renderSplit({
      containerHeight: 200
    })
    for (const pane of [peoplePane, groupsPane]) {
      expect(pane.style.minHeight).toBe('96px')
      expect(pane.classList.contains('shrink-0')).toBe(false)
    }
    dragSeparator(peopleSeparator, 200, 20)
    fireEvent.keyDown(groupsSeparator, { key: 'ArrowUp' })
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(96)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(96)
  })

  it('persists both resized heights and hydrates them back from storage', () => {
    const { peoplePane, groupsPane, peopleSeparator, groupsSeparator } = renderSplit({
      containerHeight: 700,
      peopleHeight: 200,
      groupsHeight: 120
    })

    dragSeparator(peopleSeparator, 200, 240, 1)
    setBoxHeight(peoplePane, 240)
    dragSeparator(groupsSeparator, 360, 420, 2)

    const stored = JSON.parse(window.localStorage.getItem(UI_STORAGE_KEY) ?? '{}')
    expect(stored.sidebarPeopleHeight).toBe(240)
    expect(stored.sidebarGroupsHeight).toBe(180)

    useAppStore.setState(useAppStore.getInitialState(), true)
    useAppStore.getState().hydratePersistedUI(readLocalWebUIState(), 'sync')
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(240)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(180)
    expect(peoplePane.style.height).toBe('240px')
    expect(groupsPane.style.height).toBe('180px')
  })

  it('resets each section independently on double-click and persists null', () => {
    const { peoplePane, groupsPane, peopleSeparator, groupsSeparator } = renderSplit({
      containerHeight: 700,
      peopleHeight: 200,
      groupsHeight: 120
    })

    dragSeparator(peopleSeparator, 200, 250, 1)
    setBoxHeight(peoplePane, 250)
    dragSeparator(groupsSeparator, 370, 430, 2)

    fireEvent.doubleClick(peopleSeparator)
    expect(useAppStore.getState().sidebarPeopleHeight).toBeNull()
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(180)
    expect(peoplePane.style.height).toBe('')
    expect(peoplePane.style.maxHeight).toBe('34%')

    fireEvent.doubleClick(groupsSeparator)
    expect(useAppStore.getState().sidebarGroupsHeight).toBeNull()
    expect(groupsPane.style.height).toBe('')
    expect(groupsPane.style.maxHeight).toBe('30%')

    const stored = JSON.parse(window.localStorage.getItem(UI_STORAGE_KEY) ?? '{}')
    expect(stored.sidebarPeopleHeight).toBeNull()
    expect(stored.sidebarGroupsHeight).toBeNull()
  })

  it('keeps the People splitter active and expands Groups when Bots is collapsed', () => {
    useAppStore.setState({ collapsedGroups: new Set([BOTS_GROUP_KEY]) })
    const { groupsPane, peopleSeparator, groupsSeparator } = renderSplit()

    expect(peopleSeparator).not.toBeNull()
    expect(groupsSeparator).toBeNull()
    expect(groupsPane.style.maxHeight).toBe('')
    expect(groupsPane.className).toContain('flex-1')
  })
})
