// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BotMemoryHistory } from './bots/BotMemoryHistory'
import { WorkspaceCleanupActivitySection } from './workspace-cleanup/workspace-cleanup-activity-section'
import { RuntimeAccessGrantList } from './runtime-environments/pairing/RuntimeAccessGrantList'
import { ExternalAgentsGroup } from './integrations/ExternalAgentsGroup'
import type { ExternalAgentsState } from './integrations/use-external-agents'

describe('Settings empty, loading, and failure states', () => {
  it('shows skeleton while BotMemoryHistory loads, surfaces failure with retry, and settles to No changes yet', async () => {
    let failFirst = true
    const load = vi.fn(async () => {
      if (failFirst) {
        failFirst = false
        throw new Error('ECONNREFUSED 127.0.0.1:4400')
      }
      return []
    })
    render(
      <BotMemoryHistory
        load={load}
        undo={async () => false}
        version="v1"
        onChanged={async () => undefined}
      />
    )

    expect(screen.getByRole('status', { name: 'Loading history' })).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByText('Couldn’t load history')).toBeTruthy()
    })
    expect(screen.queryByText(/ECONNREFUSED/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(screen.getByText('No changes yet')).toBeTruthy()
    })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows skeleton, sanitized failure with retry, and No cleanup runs yet in WorkspaceCleanupActivitySection', () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <WorkspaceCleanupActivitySection hostReport={{ state: 'loading' }} onRetry={onRetry} />
    )
    expect(screen.getByRole('status', { name: 'Loading activity' })).toBeTruthy()

    rerender(
      <WorkspaceCleanupActivitySection
        hostReport={{ state: 'error', message: 'ETIMEDOUT after 30000ms' }}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText('Couldn’t load activity')).toBeTruthy()
    expect(screen.queryByText(/ETIMEDOUT/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <WorkspaceCleanupActivitySection
        hostReport={{
          state: 'ready',
          readAt: 1000,
          report: { runs: [], nextRunAt: null, running: false }
        }}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText('No cleanup runs yet')).toBeTruthy()
  })

  it('shows skeleton while RuntimeAccessGrantList loads and No active links yet when empty', () => {
    const { rerender } = render(
      <RuntimeAccessGrantList
        grants={[]}
        currentGrantId={null}
        isLoading
        revokingGrantId={null}
        onRevoke={() => undefined}
      />
    )
    expect(screen.getByRole('status', { name: 'Loading active links' })).toBeTruthy()

    rerender(
      <RuntimeAccessGrantList
        grants={[]}
        currentGrantId={null}
        isLoading={false}
        revokingGrantId={null}
        onRevoke={() => undefined}
      />
    )
    expect(screen.getByText('No active links yet')).toBeTruthy()
  })

  it('shows skeleton while ExternalAgentsGroup loads and No external agents yet when empty', () => {
    const onAttach = vi.fn()
    const baseAgents: ExternalAgentsState = {
      clients: null,
      failed: false,
      pending: new Set(),
      setAccess: vi.fn(),
      setManaged: vi.fn(),
      rename: vi.fn(),
      plan: vi.fn(),
      attach: vi.fn(),
      detach: vi.fn(),
      entry: vi.fn()
    }
    const { rerender } = render(<ExternalAgentsGroup agents={baseAgents} onAttach={onAttach} />)
    expect(screen.getByRole('status', { name: 'Loading external agents' })).toBeTruthy()

    rerender(<ExternalAgentsGroup agents={{ ...baseAgents, clients: [] }} onAttach={onAttach} />)
    expect(screen.getByText('No external agents yet')).toBeTruthy()
    const attachButtons = screen.getAllByRole('button', { name: 'Attach an agent' })
    expect(attachButtons).toHaveLength(1)
    fireEvent.click(attachButtons[0]!)
    expect(onAttach).toHaveBeenCalledTimes(1)
  })
})
