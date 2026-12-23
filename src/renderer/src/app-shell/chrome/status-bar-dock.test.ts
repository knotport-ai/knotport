import { describe, expect, it } from 'vitest'
import { selectStatusBarDocked, viewHasSidebar } from './status-bar-dock'

describe('status bar home', () => {
  it('docks at the foot of the sidebar while the workspace list is on screen', () => {
    expect(selectStatusBarDocked({ activeView: 'terminal', sidebarOpen: true })).toBe(true)
  })

  it('takes the full-width row once the list is closed', () => {
    expect(selectStatusBarDocked({ activeView: 'terminal', sidebarOpen: false })).toBe(false)
  })

  it.each(['settings', 'activity', 'space'] as const)(
    'takes the full-width row on the %s page, which has no list beside it',
    (activeView) => {
      expect(viewHasSidebar(activeView)).toBe(false)
      expect(selectStatusBarDocked({ activeView, sidebarOpen: true })).toBe(false)
    }
  )
})
