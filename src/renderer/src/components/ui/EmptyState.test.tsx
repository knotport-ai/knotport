// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmptyState } from './EmptyState'
import { RailPageEmptyState } from '@/components/rail-page/RailPageEmptyState'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('EmptyState', () => {
  it('renders page size with picture, title, description, and actions, keeping controls outside the live region', () => {
    const onPrimary = vi.fn()
    const onSecondary = vi.fn()
    const { container } = render(
      <EmptyState
        size="page"
        kind="first-use"
        picture={<svg data-testid="pic" />}
        title="No GitHub work yet"
        description="Issues and pull requests appear here."
        primaryAction={{ label: 'Create issue', onClick: onPrimary }}
        secondaryAction={{ label: 'Choose projects', onClick: onSecondary }}
      />
    )
    const root = container.querySelector('[data-empty-state]')
    expect(root?.getAttribute('data-empty-state-size')).toBe('page')
    expect(root?.getAttribute('data-empty-state-kind')).toBe('first-use')
    expect(root?.getAttribute('role')).toBeNull()

    const status = container.querySelector('[role="status"]')
    expect(status).toBeTruthy()
    expect(status?.textContent).toContain('No GitHub work yet')
    expect(status?.textContent).toContain('Issues and pull requests appear here.')
    expect(status?.querySelector('button')).toBeNull()

    expect(screen.getByTestId('pic')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose projects' }))
    expect(onPrimary).toHaveBeenCalledTimes(1)
    expect(onSecondary).toHaveBeenCalledTimes(1)
  })

  it('does not re-announce query keystrokes for no-results and never uses role="alert"', () => {
    const { container } = render(
      <EmptyState
        size="page"
        kind="no-results"
        title="No runs match “alpha”"
        secondaryAction={{ label: 'Clear search' }}
      />
    )
    const root = container.querySelector('[data-empty-state]')
    expect(root?.getAttribute('aria-live')).toBeNull()
    expect(root?.getAttribute('role')).toBeNull()
    const live = container.querySelector('[aria-live="polite"]')
    expect(live).toBeTruthy()
    expect(live?.textContent).not.toContain('alpha')
  })

  it('uses neutral picture tone for all-done and no-access, failed tone for failed', () => {
    const { container: allDone } = render(
      <EmptyState size="page" kind="all-done" picture={<svg />} title="All caught up" />
    )
    expect(
      allDone.querySelector('[data-empty-state-picture]')?.getAttribute('data-empty-state-picture')
    ).toBe('neutral')

    const { container: noAccess } = render(
      <EmptyState size="page" kind="no-access" picture={<svg />} title="Sign in" />
    )
    expect(
      noAccess.querySelector('[data-empty-state-picture]')?.getAttribute('data-empty-state-picture')
    ).toBe('neutral')

    const { container: failed } = render(
      <EmptyState size="page" kind="failed" picture={<svg />} title="Couldn’t load items" />
    )
    expect(
      failed.querySelector('[data-empty-state-picture]')?.getAttribute('data-empty-state-picture')
    ).toBe('failed')
  })

  it('keeps raw error text redacted behind a collapsible Details disclosure outside the live region', () => {
    const { container } = render(
      <EmptyState
        size="page"
        kind="failed"
        title="Couldn’t load this pull request"
        description="Nothing was lost."
        secondaryAction={{ label: 'Try again', retry: true }}
        details="GraphQL error: HTTP 502 Bad Gateway token=ghp_1234567890abcdef1234567890abcdef1234"
      />
    )
    expect(screen.queryByText(/HTTP 502 Bad Gateway/)).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(container.querySelector('[role="status"]')?.contains(toggle)).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/HTTP 502 Bad Gateway/)).toBeTruthy()
    expect(screen.queryByText(/ghp_1234567890abcdef1234567890abcdef1234/)).toBeNull()
  })

  it('renders card, row, and menu sizes cleanly, supporting details on card and row and retry only on failed menus', () => {
    const onRetry = vi.fn()
    const { container: card } = render(
      <EmptyState
        size="card"
        kind="failed"
        picture={<svg />}
        title="Couldn’t load SSH hosts"
        primaryAction={{ label: 'Try again', retry: true, onClick: onRetry }}
        details="connect ECONNREFUSED"
      />
    )
    expect(card.querySelector('[data-empty-state-tile]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText('connect ECONNREFUSED')).toBeTruthy()
    cleanup()

    render(
      <EmptyState
        size="row"
        kind="failed"
        title="Couldn’t load recent calls"
        description="This host needs an update."
        details="host_needs_update"
        primaryAction={{ label: 'Try again' }}
      />
    )
    expect(screen.getByText('Couldn’t load recent calls')).toBeTruthy()
    expect(screen.getByText('This host needs an update.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText('host_needs_update')).toBeTruthy()
    cleanup()

    render(
      <EmptyState
        size="menu"
        kind="no-results"
        title="No authors match “mira”"
        primaryAction={{ label: 'Should not render on non-failed menu' }}
      />
    )
    expect(screen.getByText('No authors match “mira”')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()

    render(
      <EmptyState
        size="menu"
        kind="failed"
        title="Couldn’t load authors"
        primaryAction={{ label: 'Try again' }}
      />
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('renders both primary and secondary actions on card size with a wrapping container for 220px sidebars', () => {
    const onRetry = vi.fn()
    const onSecondary = vi.fn()
    render(
      <div style={{ width: 220 }}>
        <EmptyState
          size="card"
          kind="failed"
          title="Couldn’t compare with origin/main"
          primaryAction={{ retry: true, onClick: onRetry }}
          secondaryAction={{ label: 'Change Base Ref', onClick: onSecondary }}
        />
      </div>
    )
    const retryBtn = screen.getByRole('button', { name: 'Try again' })
    const secondaryBtn = screen.getByRole('button', { name: 'Change Base Ref' })
    const actionsWrapper = retryBtn.parentElement
    expect(actionsWrapper?.className).toContain('flex-wrap')
    expect(actionsWrapper?.className).toContain('min-w-0')
    expect(actionsWrapper?.className).toContain('max-w-full')
    expect(actionsWrapper?.className).not.toContain('shrink-0')
    fireEvent.click(retryBtn)
    fireEvent.click(secondaryBtn)
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onSecondary).toHaveBeenCalledTimes(1)
  })

  it('preserves RailPageEmptyState original centered look and aria-busy', () => {
    const { container, rerender } = render(
      <RailPageEmptyState
        icon={<svg data-testid="legacy-icon" />}
        title="No projects"
        detail="Connect a GitHub project."
        actions={<button type="button">Connect</button>}
      />
    )
    expect(
      container.querySelector('[data-rail-page-empty-state]')?.getAttribute('aria-busy')
    ).toBeNull()
    expect(screen.getByTestId('legacy-icon')).toBeTruthy()
    expect(screen.getByText('No projects')).toBeTruthy()
    expect(screen.getByText('Connect a GitHub project.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy()

    rerender(
      <RailPageEmptyState icon={<svg data-testid="legacy-icon" />} title="Loading projects" busy />
    )
    expect(container.querySelector('[data-rail-page-empty-state]')?.getAttribute('aria-busy')).toBe(
      'true'
    )
    expect(screen.queryByTestId('legacy-icon')).toBeNull()
  })
})
