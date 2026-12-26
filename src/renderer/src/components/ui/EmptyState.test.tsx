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
  it('renders page size with picture, title, description, and actions', () => {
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
    expect(root?.getAttribute('role')).toBe('status')
    expect(screen.getByTestId('pic')).toBeTruthy()
    expect(screen.getByText('No GitHub work yet')).toBeTruthy()
    expect(screen.getByText('Issues and pull requests appear here.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose projects' }))
    expect(onPrimary).toHaveBeenCalledTimes(1)
    expect(onSecondary).toHaveBeenCalledTimes(1)
  })

  it('uses aria-live="polite" and never role="alert" for no-results', () => {
    const { container } = render(
      <EmptyState
        size="page"
        kind="no-results"
        title="No runs match these filters"
        secondaryAction={{ label: 'Clear filters' }}
      />
    )
    const root = container.querySelector('[data-empty-state]')
    expect(root?.getAttribute('aria-live')).toBe('polite')
    expect(root?.getAttribute('role')).toBeNull()
  })

  it('uses neutral picture tone for all-done and no-access, failed tone for failed', () => {
    const { container: allDone } = render(
      <EmptyState size="page" kind="all-done" picture={<svg />} title="All caught up" />
    )
    expect(allDone.querySelector('[data-empty-state-picture]')?.getAttribute('data-empty-state-picture')).toBe('neutral')

    const { container: noAccess } = render(
      <EmptyState size="page" kind="no-access" picture={<svg />} title="Sign in" />
    )
    expect(noAccess.querySelector('[data-empty-state-picture]')?.getAttribute('data-empty-state-picture')).toBe('neutral')

    const { container: failed } = render(
      <EmptyState size="page" kind="failed" picture={<svg />} title="Couldn’t load items" />
    )
    expect(failed.querySelector('[data-empty-state-picture]')?.getAttribute('data-empty-state-picture')).toBe('failed')
  })

  it('keeps raw error text behind a collapsible Details disclosure', () => {
    render(
      <EmptyState
        size="page"
        kind="failed"
        title="Couldn’t load this pull request"
        description="Nothing was lost."
        secondaryAction={{ label: 'Try again', retry: true }}
        details="GraphQL error: HTTP 502 Bad Gateway"
      />
    )
    expect(screen.queryByText(/HTTP 502 Bad Gateway/)).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('GraphQL error: HTTP 502 Bad Gateway')).toBeTruthy()
  })

  it('renders card, row, and menu sizes cleanly, keeping inline Try again only on failed menus', () => {
    const onRetry = vi.fn()
    const { container: card } = render(
      <EmptyState
        size="card"
        kind="failed"
        picture={<svg />}
        title="Couldn’t load SSH hosts"
        primaryAction={{ label: 'Try again', retry: true, onClick: onRetry }}
      />
    )
    expect(card.querySelector('[data-empty-state-tile]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    cleanup()

    render(
      <EmptyState
        size="row"
        kind="first-use"
        title="No files yet"
        primaryAction={{ label: 'Add file' }}
      />
    )
    expect(screen.getByText('No files yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add file' })).toBeTruthy()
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

  it('preserves RailPageEmptyState legacy alias props', () => {
    render(
      <RailPageEmptyState
        icon={<svg data-testid="legacy-icon" />}
        title="No projects"
        detail="Connect a GitHub project."
        actions={<button type="button">Connect</button>}
      />
    )
    expect(screen.getByTestId('legacy-icon')).toBeTruthy()
    expect(screen.getByText('No projects')).toBeTruthy()
    expect(screen.getByText('Connect a GitHub project.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy()
  })
})
