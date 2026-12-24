import { describe, expect, it } from 'vitest'
import { selectStatusStripShown, viewHasSidebar } from './status-strip-shown'

describe('status strip', () => {
  it('shows with the workspace list and folds with it', () => {
    expect(selectStatusStripShown({ activeView: 'terminal', sidebarOpen: true })).toBe(true)
    expect(selectStatusStripShown({ activeView: 'terminal', sidebarOpen: false })).toBe(false)
    expect(selectStatusStripShown({ activeView: 'tasks', sidebarOpen: true })).toBe(false)
  })

  it.each(['settings', 'activity', 'space'] as const)(
    'is not on the %s page, which has no list beside it',
    (activeView) => {
      expect(viewHasSidebar(activeView)).toBe(false)
      expect(selectStatusStripShown({ activeView, sidebarOpen: true })).toBe(false)
    }
  )
})
