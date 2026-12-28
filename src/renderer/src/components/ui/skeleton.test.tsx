// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Skeleton } from './skeleton'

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
