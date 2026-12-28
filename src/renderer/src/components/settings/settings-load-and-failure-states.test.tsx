// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BotMemoryHistory } from './bots/BotMemoryHistory'
import { WorkspaceCleanupActivitySection } from './workspace-cleanup/workspace-cleanup-activity-section'
import { RuntimeAccessGrantList } from './runtime-environments/pairing/RuntimeAccessGrantList'
import { ExternalAgentsGroup } from './integrations/ExternalAgentsGroup'
import type { ExternalAgentsState } from './integrations/use-external-agents'
import {
  microphoneAccessErrorDetails,
  microphoneAccessErrorMessage
} from './voice/voice-microphone-access-errors'
import { useAccountsPaneRoster } from './accounts/use-accounts-pane-roster'
import * as providerAccountsClient from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { toast } from 'sonner'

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

  it('keeps raw microphone DOMException text out of the description and puts redacted detail in Details', () => {
    const err = new Error('Audio device busy token=sk-reviewfake0123456789abcdefXYZ')
    err.name = 'NotReadableError'
    const description = microphoneAccessErrorMessage(err)
    const details = microphoneAccessErrorDetails(err)
    expect(description).toBe('Nothing was lost; try again in a moment.')
    expect(description).not.toContain('Audio device busy')
    expect(description).not.toContain('sk-reviewfake')
    expect(details).toContain('Audio device busy')
    expect(details).not.toContain('sk-reviewfake0123456789abcdefXYZ')

    const denied = new Error('Permission denied by OS')
    denied.name = 'NotAllowedError'
    expect(microphoneAccessErrorMessage(denied)).toContain('Microphone access is blocked')
    expect(microphoneAccessErrorDetails(denied)).toBeNull()
  })

  it('keeps loaded accounts visible when a post-reorder reload fails and only resets hasSnapshot on scope change', () => {
    const callbacks: Parameters<typeof providerAccountsClient.watchProviderAccounts>[1][] = []
    const watchSpy = vi
      .spyOn(providerAccountsClient, 'watchProviderAccounts')
      .mockImplementation((_owner, cbs) => {
        callbacks.push(cbs)
        return { close: vi.fn() }
      })
    const toastSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')

    let latest: ReturnType<typeof useAccountsPaneRoster> | null = null
    function Harness({ scope }: { scope: string | null }) {
      latest = useAccountsPaneRoster(scope)
      return null
    }

    const { rerender } = render(<Harness scope={null} />)
    expect(callbacks).toHaveLength(1)
    // Initial snapshot succeeds
    callbacks[0]!.onSnapshot({
      codex: providerAccountsClient.emptyCodexAccountsState(),
      claude: providerAccountsClient.emptyClaudeAccountsState(),
      rateLimits: null
    })
    rerender(<Harness scope={null} />)
    expect(latest!.rosterError).toBeNull()

    // Trigger reloadRoster (same scope, as after a reorder) and fail it
    latest!.reloadRoster()
    rerender(<Harness scope={null} />)
    expect(callbacks).toHaveLength(2)
    callbacks[1]!.onError(new Error('temporary refresh failure'))
    rerender(<Harness scope={null} />)
    expect(latest!.rosterError).toBeNull()
    expect(toastSpy).toHaveBeenCalledTimes(1)

    // Changing scope resets hasSnapshotRef so a failure on the new scope sets rosterError
    rerender(<Harness scope="env-remote" />)
    expect(callbacks).toHaveLength(3)
    callbacks[2]!.onError(new Error('remote unreachable'))
    rerender(<Harness scope="env-remote" />)
    expect(latest!.rosterError).toBeInstanceOf(Error)

    watchSpy.mockRestore()
    toastSpy.mockRestore()
  })
})
