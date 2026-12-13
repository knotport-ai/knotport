// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

beforeEach(() => {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/home/test'),
      experimentalAppRail: true,
      showArtifactsButton: true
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

describe('AppRail Network entry (Option S6 Chiral Crystal Lattice)', () => {
  it('renders the Network rail button with Option S6 hexagonal crystal lattice icon, aria-label, and tooltip', async () => {
    render(
      <I18nProvider>
        <TooltipProvider delayDuration={0}>
          <AppRail listVisible />
        </TooltipProvider>
      </I18nProvider>
    )

    const networkButton = document.querySelector<HTMLButtonElement>(
      '[data-app-rail-item="artifacts"]'
    )
    expect(networkButton).not.toBeNull()
    expect(networkButton?.getAttribute('aria-label')).toBe('Network')

    const svg = networkButton?.querySelector<SVGSVGElement>('svg[data-knotport-network-icon]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg?.getAttribute('stroke-width')).toBe('1.75')
    expect(svg?.querySelector('polygon')?.getAttribute('points')).toBe(
      '12 3 19.8 7.5 19.8 16.5 12 21 4.2 16.5 4.2 7.5'
    )
    expect(svg?.querySelector('circle')?.getAttribute('r')).toBe('2.2')
    expect(svg?.querySelectorAll('path').length).toBe(6)

    fireEvent.pointerMove(networkButton!)
    fireEvent.mouseEnter(networkButton!)
    await waitFor(() => {
      expect(networkButton?.getAttribute('data-state')).toMatch(/open/)
    })
    expect(screen.getByRole('tooltip').textContent).toBe('Network')

    fireEvent.click(networkButton!)
    expect(useAppStore.getState().activeView).toBe('artifacts')
  })
})
