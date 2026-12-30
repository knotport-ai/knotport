// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LoadArea } from './LoadArea'
import { Skeleton } from './skeleton'
import { EmptyState } from './EmptyState'

afterEach(() => {
  cleanup()
})

describe('LoadArea', () => {
  it('renders skeleton while loading, failed state on error, and content when ready', () => {
    const skeleton = <Skeleton className="h-6 w-40" />
    const failed = (
      <EmptyState
        size="card"
        kind="failed"
        title="Couldn’t load SSH hosts"
        primaryAction={{ label: 'Try again', retry: true }}
      />
    )
    const content = <div data-testid="rows">3 hosts</div>

    const { container, rerender } = render(
      <LoadArea status="loading" skeleton={skeleton} failed={failed}>
        {content}
      </LoadArea>
    )
    expect(container.querySelector('[data-load-area="loading"]')?.getAttribute('aria-busy')).toBe(
      'true'
    )
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy()
    expect(screen.queryByTestId('rows')).toBeNull()

    rerender(
      <LoadArea status="failed" skeleton={skeleton} failed={failed}>
        {content}
      </LoadArea>
    )
    expect(
      container.querySelector('[data-load-area="failed"]')?.getAttribute('aria-busy')
    ).toBeNull()
    expect(screen.getByText('Couldn’t load SSH hosts')).toBeTruthy()
    expect(screen.queryByTestId('rows')).toBeNull()

    rerender(
      <LoadArea status="ready" skeleton={skeleton} failed={failed}>
        {content}
      </LoadArea>
    )
    expect(container.querySelector('[data-load-area="ready"]')).toBeTruthy()
    expect(screen.getByTestId('rows')).toBeTruthy()
    expect(screen.queryByText('Couldn’t load SSH hosts')).toBeNull()
  })
})
