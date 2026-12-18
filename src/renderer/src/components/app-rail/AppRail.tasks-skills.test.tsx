// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type * as AppRailMoreMenu from './AppRailMoreMenu'

vi.mock('./AppRailMoreMenu', async (importActual) => ({
  ...(await importActual<typeof AppRailMoreMenu>()),
  useAppRailSlotCapacity: () => Number.POSITIVE_INFINITY
}))

import { AppRail } from './AppRail'
import SidebarNav from '../sidebar/chrome/SidebarNav'

beforeEach(() => {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/home/test'),
      experimentalAppRail: false,
      appRailAutoHide: true,
      experimentalActivityCenter: true,
      showTasksButton: true,
      showSkillsButton: true
    },
    activeView: 'terminal',
    sidebarBody: 'workspaces',
    sidebarOpen: true
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('AppRail Tasks (T5) and Skills (K5) entries', () => {
  it('keeps all destinations on the docked rail when loading legacy flags', () => {
    const { container } = render(
      <I18nProvider>
        <TooltipProvider>
          <AppRail listVisible />
          <SidebarNav />
        </TooltipProvider>
      </I18nProvider>
    )
    const navigation = container.querySelector('[data-contextual-tour-target="sidebar-navigation"]')
    expect(navigation?.textContent).toContain('Search')
    expect(navigation?.textContent).not.toMatch(/Activity|Tasks|Automations/)
    expect(container.querySelector('nav')?.style.width).toBe('40px')
    for (const item of ['activity', 'tasks', 'automations']) {
      expect(container.querySelectorAll(`nav [data-app-rail-item="${item}"]`)).toHaveLength(1)
    }
    expect(container.querySelector('[data-app-rail-auto-hide]')).toBeNull()
  })
  it('renders KnotportTasksIcon (T5) for Tasks and activates the tasks view on click', () => {
    render(
      <I18nProvider>
        <TooltipProvider delayDuration={0}>
          <AppRail listVisible />
        </TooltipProvider>
      </I18nProvider>
    )

    const tasksButton = document.querySelector<HTMLButtonElement>('[data-app-rail-item="tasks"]')
    expect(tasksButton).not.toBeNull()
    expect(tasksButton?.getAttribute('aria-label')).toBe('Tasks')

    const svg = tasksButton?.querySelector<SVGSVGElement>('svg[data-icon="knotport-tasks"]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg?.getAttribute('stroke-width')).toBe('1.75')
    expect(
      Array.from(svg?.querySelectorAll('path') ?? []).map((path) => path.getAttribute('d'))
    ).toEqual(['M12 3a9 9 0 1 0 9 9', 'M21 5 12 14l-3-3'])

    fireEvent.click(tasksButton!)
    expect(useAppStore.getState().activeView).toBe('tasks')
  })

  it('renders KnotportSkillsIcon (K5) for Skills and activates the skills view on click', () => {
    render(
      <I18nProvider>
        <TooltipProvider delayDuration={0}>
          <AppRail listVisible />
        </TooltipProvider>
      </I18nProvider>
    )

    const skillsButton = document.querySelector<HTMLButtonElement>('[data-app-rail-item="skills"]')
    expect(skillsButton).not.toBeNull()
    expect(skillsButton?.getAttribute('aria-label')).toBe('Skills')

    const svg = skillsButton?.querySelector<SVGSVGElement>('svg[data-icon="knotport-skills"]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg?.getAttribute('stroke-width')).toBe('1.75')
    expect(
      Array.from(svg?.querySelectorAll('path') ?? []).map((path) => path.getAttribute('d'))
    ).toEqual(['M8.5 4 13 11.5H4Z', 'm14.5 15 5 5', 'm19.5 15-5 5'])
    expect(svg?.querySelector('circle')?.getAttribute('r')).toBe('3.25')
    expect(svg?.querySelector('rect')?.getAttribute('width')).toBe('6.5')

    fireEvent.click(skillsButton!)
    expect(useAppStore.getState().activeView).toBe('skills')
  })
})
