// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BotMemoryHistory } from './bots/BotMemoryHistory'
import { WorkspaceCleanupActivitySection } from './workspace-cleanup/workspace-cleanup-activity-section'
import { RuntimeAccessGrantList } from './runtime-environments/pairing/RuntimeAccessGrantList'
import { ExternalAgentsGroup } from './integrations/ExternalAgentsGroup'
import type { ExternalAgentsState } from './integrations/use-external-agents'
import { microphoneAccessErrorMessage } from './voice/voice-microphone-access-errors'
import { VoiceMicrophoneTestPanel } from './voice/VoiceMicrophoneTestPanel'
import { BrowserUserAgentSetting } from './browser/BrowserUserAgentSetting'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAccountsPaneRoster } from './accounts/use-accounts-pane-roster'
import * as providerAccountsClient from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { toast } from 'sonner'

describe('Settings empty, loading, and failure states', () => {
  afterEach(() => {
    cleanup()
  })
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

  it('maps microphone DOMException names to plain words and keeps the raw text off the Test panel', () => {
    const inUseErr = new Error('Audio device busy token=sk-reviewfake0123456789abcdefXYZ')
    inUseErr.name = 'NotReadableError'
    expect(microphoneAccessErrorMessage(inUseErr)).toBe(
      'Another app may be using this microphone. Close it, then try again.'
    )

    const trackStartErr = new Error('Track start failed')
    trackStartErr.name = 'TrackStartError'
    expect(microphoneAccessErrorMessage(trackStartErr)).toBe(
      'Another app may be using this microphone. Close it, then try again.'
    )

    const overconstrainedErr = new Error('Device unplugged')
    overconstrainedErr.name = 'OverconstrainedError'
    expect(microphoneAccessErrorMessage(overconstrainedErr)).toBe(
      'This microphone is no longer available. Pick another one, then try again.'
    )

    const unknownErr = new Error('Unexpected abort')
    unknownErr.name = 'AbortError'
    expect(microphoneAccessErrorMessage(unknownErr)).toBe(
      'Knotport couldn’t use this microphone. Check that it’s connected and not in use, then try again.'
    )

    const denied = new Error('Permission denied by OS')
    denied.name = 'NotAllowedError'
    expect(microphoneAccessErrorMessage(denied)).toContain('Microphone access is blocked')

    render(
      <VoiceMicrophoneTestPanel
        phase={{ kind: 'failed', error: inUseErr }}
        heard={null}
        level={0}
        modelLabel={undefined}
        microphoneError={microphoneAccessErrorMessage}
        onStop={() => undefined}
        onSkip={() => undefined}
        onPlayAgain={() => undefined}
        onTestAgain={() => undefined}
      />
    )
    expect(screen.getByRole('alert').textContent).toBe(
      'Another app may be using this microphone. Close it, then try again.'
    )
    expect(screen.queryByText(/Audio device busy|sk-reviewfake/)).toBeNull()
  })

  it('shows a subject sentence and keeps the reason off screen when changing browser identity fails', async () => {
    const prevApi = Reflect.get(window, 'api')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    Reflect.set(window, 'api', {
      browser: {
        identityGet: vi.fn(async () => ({
          identity: { configuredMode: 'clean', restartRequired: false },
          migrationNotice: null
        })),
        identitySet: vi.fn(async () => ({
          ok: false as const,
          error: {
            code: 'browser_identity_write_failed',
            message: 'ENOSPC: no space left token=sk-reviewfake0123456789abcdefXYZ'
          }
        }))
      }
    })
    try {
      render(
        <TooltipProvider>
          <BrowserUserAgentSetting />
        </TooltipProvider>
      )
      const nativeOption = await screen.findByRole('radio', { name: 'Native' })
      fireEvent.click(nativeOption)
      expect(
        await screen.findByText('Couldn’t change the browser identity. Try again.')
      ).toBeTruthy()
      expect(screen.queryByText(/ENOSPC|sk-reviewfake/)).toBeNull()
      // The line under the label has no room for Details, so the reason goes to the log.
      expect(document.body.textContent).not.toMatch(/ENOSPC|sk-reviewfake/)
      expect(logged).toHaveBeenCalledWith(
        '[browser-identity] change failed',
        expect.objectContaining({ code: 'browser_identity_write_failed' })
      )
    } finally {
      Reflect.set(window, 'api', prevApi)
      logged.mockRestore()
    }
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
