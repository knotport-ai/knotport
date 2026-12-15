import { describe, expect, it } from 'vitest'
import { shouldShowMobileButton } from './SidebarNav'

describe('sidebar Mobile item visibility', () => {
  it('shows when no choice is saved, so pairing a phone can be found', () => {
    expect(shouldShowMobileButton(null)).toBe(true)
    expect(shouldShowMobileButton(undefined)).toBe(true)
    expect(shouldShowMobileButton({})).toBe(true)
  })

  it('follows a saved choice', () => {
    expect(shouldShowMobileButton({ showMobileButton: true })).toBe(true)
    expect(shouldShowMobileButton({ showMobileButton: false })).toBe(false)
  })
})
