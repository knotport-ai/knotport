// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installWebPreloadApi } from '@/web/web-preload-api'
import { AppearanceInterfaceSection } from './AppearanceInterfaceSection'
import { AppIconSelector } from './AppIconSelector'
import { getAppearancePaneSearchEntries } from './appearance-search'

beforeAll(() => {
  installWebPreloadApi()
})

afterEach(() => {
  cleanup()
})

describe('Appearance color mode simplification', () => {
  it('offers only System, Dark, and Light without theme pickers or theme plugin controls', () => {
    const settings = getDefaultSettings('/test')
    render(
      <TooltipProvider>
        <AppearanceInterfaceSection
          settings={settings}
          updateSettings={() => {}}
          applyTheme={() => {}}
          fontSuggestions={[]}
          isDesktopMac={false}
          isDesktopWindows={false}
        />
      </TooltipProvider>
    )

    expect(screen.getByRole('radio', { name: 'System' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Light' })).toBeTruthy()

    expect(screen.queryByRole('button', { name: /Browse themes/i })).toBeNull()
    expect(screen.queryByText('Light theme')).toBeNull()
    expect(screen.queryByText('Dark theme')).toBeNull()
    expect(screen.queryByText('Light editor theme')).toBeNull()
    expect(screen.queryByText('Dark editor theme')).toBeNull()
    expect(screen.queryByText('Icon theme')).toBeNull()
  })

  it('omits editor theme and match terminal search entries', () => {
    const entries = getAppearancePaneSearchEntries()
    expect(entries.some((entry) => entry.title === 'Editor theme')).toBe(false)
    const themeEntry = entries.find((entry) => entry.title === 'Theme')
    expect(themeEntry?.keywords).not.toContain('match terminal')
  })

  it('shows all five named app icons as one radio group', () => {
    const onChange = vi.fn()
    render(<AppIconSelector value="coral" onChange={onChange} />)
    expect(screen.getByRole('radiogroup', { name: 'App icon' })).toBeTruthy()
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios).toHaveLength(5)
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1)
    expect(radios.filter((radio) => radio.checked).map((radio) => radio.value)).toEqual(['coral'])
    for (const name of ['Orange', 'Caramel', 'Coral', 'Glacier Blue', 'Milk White']) {
      expect(screen.getByRole('radio', { name })).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('radio', { name: 'Glacier Blue' }))
    expect(onChange).toHaveBeenCalledWith('glacier')
    expect(screen.queryByRole('button')).toBeNull()
    expect(
      getAppearancePaneSearchEntries().find((entry) => entry.title === 'App icon')?.keywords
    ).toContain('Milk White')
  })
})
