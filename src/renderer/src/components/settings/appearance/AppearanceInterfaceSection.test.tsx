// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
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

  it('keeps AppIconSelector intact', () => {
    render(
      <TooltipProvider>
        <AppIconSelector value="classic" onChange={() => {}} />
      </TooltipProvider>
    )
    expect(screen.getByRole('img', { name: 'Selected app icon' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Previous icon' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Next icon' })).toBeTruthy()
  })
})
