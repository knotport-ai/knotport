// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DelayedPageFallback } from './DelayedPageFallback'
import { Skeleton, SkeletonLine, SkeletonText, type SkeletonShape } from './skeleton'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Skeleton', () => {
  it('is a borderless tinted bar that readers skip and that holds still with reduced motion', () => {
    const { container } = render(<Skeleton className="h-3 w-32" />)
    const bar = container.firstElementChild
    expect(bar?.getAttribute('data-slot')).toBe('skeleton')
    expect(bar?.getAttribute('aria-hidden')).toBe('true')
    expect([...(bar?.classList ?? [])]).toEqual(
      expect.arrayContaining([
        'block',
        'animate-pulse',
        'bg-foreground/8',
        'motion-reduce:animate-none',
        'rounded',
        'h-3',
        'w-32'
      ])
    )
    expect(bar?.className).not.toContain('border')
    expect(bar?.className).not.toContain('dark:bg-foreground/11')
    expect(bar?.className).not.toContain('reduce-effects:animate-none')
  })

  it('takes the corner of what it stands in for', () => {
    const cases: [SkeletonShape, string][] = [
      ['text', 'rounded'],
      ['control', 'rounded-md'],
      ['panel', 'rounded-lg'],
      ['card', 'rounded-xl'],
      ['pill', 'rounded-full']
    ]
    for (const [shape, expectedClass] of cases) {
      const { container, unmount } = render(<Skeleton shape={shape} className="h-6 w-14" />)
      expect(container.firstElementChild?.classList.contains(expectedClass)).toBe(true)
      unmount()
    }
  })

  it('centres a bar in one whole line of text', () => {
    const { container } = render(<SkeletonLine width={96} className="text-sm" />)
    expect(container.firstElementChild?.classList.contains('h-[1lh]')).toBe(true)
    expect(container.querySelector<HTMLElement>('[data-slot="skeleton"]')?.style.width).toBe('96px')
  })

  it('keeps the words it stands in for to itself, but wraps as they do', () => {
    const { container } = render(<SkeletonText>Signed in on this computer.</SkeletonText>)
    const words = container.firstElementChild
    expect(words?.getAttribute('aria-hidden')).toBe('true')
    expect(words?.textContent).toBe('Signed in on this computer.')
    expect(words?.firstElementChild?.classList.contains('text-transparent')).toBe(true)
  })
})

describe('DelayedPageFallback', () => {
  it('stays hidden until the delay elapses, then announces loading with skeleton bars', () => {
    vi.useFakeTimers()
    const { container } = render(<DelayedPageFallback delayMs={180} label="Loading tasks" />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(180)
    })

    const status = screen.getByRole('status', { name: 'Loading tasks' })
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.innerHTML).toContain('px-[var(--rail-page-gutter,24px)]')
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
  })
})
