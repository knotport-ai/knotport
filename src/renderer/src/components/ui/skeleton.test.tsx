// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Skeleton, SkeletonLine, SkeletonText } from './skeleton'

afterEach(cleanup)

it('is a borderless tinted bar that readers skip and that holds still with reduced motion', () => {
  const { container } = render(<Skeleton className="h-3 w-32" />)
  const bar = container.firstElementChild
  expect(bar?.getAttribute('aria-hidden')).toBe('true')
  expect([...(bar?.classList ?? [])]).toEqual(
    expect.arrayContaining(['animate-pulse', 'motion-reduce:animate-none', 'h-3', 'w-32'])
  )
  expect(bar?.className).not.toContain('border')
})

it('takes the corner of what it stands in for', () => {
  const { container } = render(<Skeleton shape="control" className="h-6 w-14" />)
  expect(container.firstElementChild?.classList.contains('rounded-md')).toBe(true)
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
