// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { ArtifactsSettingsPane } from './ArtifactsSettingsPane'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
vi.mock('@/components/knotport-profiles/use-knotport-profile-auth-status-refresh', () => ({
  useKnotportProfileAuthStatusRefresh: () => {}
}))

const rpc = vi.mocked(callRuntimeRpc)

afterEach(() => {
  cleanup()
  rpc.mockReset()
  useAppStore.setState({ knotportProfileAuthStatus: null })
})

function renderPairedPane() {
  render(
    <ArtifactsSettingsPane
      hostScope={{ target: { kind: 'environment', environmentId: 'paired' }, available: true }}
      settings={{ ...getDefaultSettings('/Users/test'), artifactSharingEnabled: true }}
      updateSettings={async () => {}}
    />
  )
  return screen.getByRole('switch', { name: 'Allow publishing public artifact links' })
}

it.each([false, true])(
  'restores confirmed consent %s when write and read-back fail',
  async (confirmed) => {
    const write = Promise.withResolvers<never>()
    const readBack = Promise.withResolvers<never>()
    rpc
      .mockResolvedValueOnce({
        settings: { artifactSharingEnabled: confirmed, artifactSharingBlockedByTeam: false }
      })
      .mockReturnValueOnce(write.promise)
      .mockReturnValueOnce(readBack.promise)

    const toggle = renderPairedPane()
    await waitFor(() => {
      expect(toggle.hasAttribute('disabled')).toBe(false)
      expect(toggle.getAttribute('aria-checked')).toBe(String(confirmed))
    })
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe(String(!confirmed))
    write.reject(new Error('Write failed'))
    await waitFor(() =>
      expect(rpc).toHaveBeenLastCalledWith(
        { kind: 'environment', environmentId: 'paired' },
        'settings.get',
        undefined,
        expect.any(Object)
      )
    )
    readBack.reject(new Error('Read-back failed'))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe(String(confirmed)))
  }
)

it('shows a read-only publishing switch when the host omits the setting', async () => {
  rpc.mockResolvedValueOnce({ settings: {} })
  const toggle = renderPairedPane()

  await screen.findByText(/^Artifact publishing is unavailable on /)
  expect(toggle.hasAttribute('disabled')).toBe(true)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
})

it('opens Network directly without fetching legacy bot-shares or skill-shares endpoints', () => {
  const openArtifactsPage = vi.fn()
  const listOwnedShares = vi.fn()
  vi.stubGlobal('api', {
    ...window.api,
    skills: {
      ...window.api?.skills,
      listOwnedShares
    }
  })
  const originalOpenArtifactsPage = useAppStore.getState().openArtifactsPage
  useAppStore.setState({ openArtifactsPage })

  try {
    render(
      <ArtifactsSettingsPane
        hostScope={{ target: { kind: 'local' }, available: true }}
        settings={{ ...getDefaultSettings('/Users/test'), artifactSharingEnabled: true }}
        updateSettings={async () => {}}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Open Network/ }))
    expect(openArtifactsPage).toHaveBeenCalledTimes(1)
    expect(listOwnedShares).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalledWith(
      expect.anything(),
      'bots.share.status',
      expect.anything(),
      expect.anything()
    )
  } finally {
    useAppStore.setState({ openArtifactsPage: originalOpenArtifactsPage })
    vi.unstubAllGlobals()
  }
})
