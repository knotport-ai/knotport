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

  it('shows all six named app icons as one radio group', () => {
    const onChange = vi.fn()
    render(<AppIconSelector value="coral" onChange={onChange} />)
    expect(screen.getByRole('radiogroup', { name: 'App icon' })).toBeTruthy()
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios).toHaveLength(6)
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1)
    expect(radios.filter((radio) => radio.checked).map((radio) => radio.value)).toEqual(['coral'])
    for (const name of ['Orange', 'Caramel', 'Coral', 'Glacier Blue', 'Milk White', 'Quiet']) {
      expect(screen.getByRole('radio', { name })).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('radio', { name: 'Glacier Blue' }))
    expect(onChange).toHaveBeenCalledWith('glacier')
    expect(screen.queryByRole('button')).toBeNull()
    expect(
      getAppearancePaneSearchEntries().find((entry) => entry.title === 'App icon')?.keywords
    ).toContain('Milk White')
  })

  it('checks Quiet for default settings', () => {
    render(<AppIconSelector value={getDefaultSettings('/test').appIcon} onChange={() => {}} />)
    expect(screen.getByRole('radio', { name: 'Quiet', checked: true })).toBeTruthy()
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1)
  })

  it("rings and checks each option in its own icon's accent, not the foreground", () => {
    render(<AppIconSelector value="caramel" onChange={() => {}} />)
    for (const id of ['orange', 'caramel', 'coral', 'glacier', 'milk', 'quiet']) {
      const option = screen.getByRole('radio', { name: new RegExp(`^${id}`, 'i') })
      const label = option.closest('label')
      // main.css scopes that icon's --app-icon-accent-light/-dark to the option.
      expect(label?.getAttribute('data-app-icon')).toBe(id)
      const tile = option.nextElementSibling
      expect(tile?.className).toContain('peer-checked:ring-(--app-icon-accent-light)')
      expect(tile?.className).toContain('dark:peer-checked:ring-(--app-icon-accent-dark)')
      expect(tile?.className).not.toContain('ring-foreground')
    }
    const checks = document.querySelectorAll('[data-app-icon] span[aria-hidden="true"]')
    expect(checks).toHaveLength(1)
    const check = checks[0]
    expect(check.closest('[data-app-icon]')?.getAttribute('data-app-icon')).toBe('caramel')
    expect(check.className).toContain('bg-(--app-icon-accent-light)')
    expect(check.className).toContain('dark:bg-(--app-icon-accent-dark)')
    expect(check.className).toContain('text-(--app-icon-accent-foreground)')
    expect(check.className).not.toMatch(/\bbg-foreground\b|\btext-background\b/)
  })
})
