// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { applyStartupAppTheme } from './use-app-theme-paint'

const root = document.documentElement

describe('first paint of a companion window', () => {
  afterEach(() => {
    root.removeAttribute('data-app-icon')
    root.classList.remove('light', 'dark')
  })

  it.each(['light', 'dark'] as const)('paints default settings in Quiet %s', (theme) => {
    applyStartupAppTheme({ ...getDefaultSettings('/home/new'), theme })
    expect(root.dataset.appIcon).toBe('quiet')
    expect(root.classList.contains(theme)).toBe(true)
  })

  it('paints a saved icon, never the default first', () => {
    applyStartupAppTheme({ ...getDefaultSettings('/home/saved'), appIcon: 'orange' })
    expect(root.dataset.appIcon).toBe('orange')
  })

  it('paints Quiet when the settings cannot be read', () => {
    applyStartupAppTheme(null)
    expect(root.dataset.appIcon).toBe('quiet')
  })
})
