// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserPageWakePlaceholder } from './BrowserPageWakePlaceholder'
import {
  clearBrowserPageFreed,
  markBrowserPageFreed,
  resetFreedBrowserPagesForTest
} from '../host-guest/retention/browser-freed-pages'

describe('BrowserPageWakePlaceholder', () => {
  afterEach(() => {
    resetFreedBrowserPagesForTest()
    vi.useRealTimers()
  })

  it('renders favicon, title, hostname, and waking status immediately for a freed active tab and fades out on commit', () => {
    vi.useFakeTimers()
    markBrowserPageFreed('page-wake-1')

    const { container } = render(
      <BrowserPageWakePlaceholder
        browserTab={{
          id: 'page-wake-1',
          url: 'https://docs.knotport.ai/guides/memory?token=secret',
          title: 'Memory Guide',
          faviconUrl: 'https://docs.knotport.ai/favicon.ico'
        }}
        isActive
        isBlankTab={false}
        showFailureOverlay={false}
      />
    )

    const overlay = container.querySelector('[data-browser-wake-placeholder="page-wake-1"]')
    expect(overlay).not.toBeNull()
    expect(overlay?.getAttribute('data-browser-wake-state')).toBe('waking')
    expect(screen.getByText('Memory Guide')).toBeTruthy()
    expect(screen.getByText('docs.knotport.ai')).toBeTruthy()
    expect(screen.getByText('Waking…')).toBeTruthy()

    act(() => {
      clearBrowserPageFreed('page-wake-1')
    })
    expect(
      container
        .querySelector('[data-browser-wake-placeholder="page-wake-1"]')
        ?.getAttribute('data-browser-wake-state')
    ).toBe('fading')

    act(() => {
      vi.advanceTimersByTime(160)
    })
    expect(container.querySelector('[data-browser-wake-placeholder="page-wake-1"]')).toBeNull()
  })
})
