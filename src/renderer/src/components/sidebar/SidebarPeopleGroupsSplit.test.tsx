// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

  it('clamps People and Groups pointer drags between 80px and max available height', () => {
    // container=700, splitters=16, botsMin=88 => max = min(490, 700 - 16 - sibling - 88)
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

    // Drag People past max (min(490, 700 - 16 - 120 - 88 = 476) = 476)
    setBoxHeight(peoplePane, 260)
    dragSeparator(peopleSeparator, 260, 620, 2)
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(476)

    // Drag People below 80px min
    setBoxHeight(peoplePane, 476)
    dragSeparator(peopleSeparator, 476, 10, 3)
    expect(useAppStore.getState().sidebarPeopleHeight).toBe(80)
    expect(peoplePane.style.height).toBe('80px')

    // Drag Groups in-bounds: 120 -> 220 (with people=80)
    setBoxHeight(peoplePane, 80)
    dragSeparator(groupsSeparator, 200, 300, 4)
    expect(groupsCapture).toHaveBeenCalledWith(4)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(220)
    expect(groupsPane.style.height).toBe('220px')
    expect(groupsPane.style.maxHeight).toBe('70%')

    // Drag Groups past 70% of 700 (490px; remaining space is 700 - 16 - 80 - 88 = 516)
    setBoxHeight(groupsPane, 220)
    dragSeparator(groupsSeparator, 300, 700, 5)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(490)

    // Drag Groups below 80px min
    setBoxHeight(groupsPane, 490)
    dragSeparator(groupsSeparator, 570, 40, 6)
    expect(useAppStore.getState().sidebarGroupsHeight).toBe(80)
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
