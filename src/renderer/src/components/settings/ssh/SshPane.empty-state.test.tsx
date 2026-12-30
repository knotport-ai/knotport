// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { SshPane } from './SshPane'
import type { SshTarget } from '../../../../../shared/remote-runtime/ssh/ssh-types'

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn()
  }
}))

function makeTarget(id: string, label: string): SshTarget {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial SshTarget test fixture with the fields SshPane renders
  return {
    id,
    label,
    host: `${label}.example.com`,
    port: 22,
    username: 'dev',
    authMethod: 'agent',
    source: 'manual'
  } as SshTarget
}

describe('SshPane empty and failed states', () => {
  const listTargets = vi.fn<() => Promise<SshTarget[]>>()

  beforeEach(() => {
    listTargets.mockReset()
    vi.mocked(toast.error).mockReset()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ssh: {
          listTargets,
          listConfigImportCandidates: vi.fn().mockResolvedValue([]),
          listRemovedConfigTargets: vi.fn().mockResolvedValue([])
        },
        runtimeEnvironments: {}
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('hides the zero-host count on load failure, clears the failure on Try again, and shows loaded hosts', async () => {
    listTargets
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:22'))
      .mockResolvedValueOnce([makeTarget('ssh-1', 'build-box')])

    render(<SshPane />)

    await waitFor(() => {
      expect(screen.getByText('Couldn’t load SSH hosts')).toBeTruthy()
    })
    expect(screen.queryByText(/0 hosts/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(screen.getByText('build-box')).toBeTruthy()
    })
    expect(screen.queryByText('Couldn’t load SSH hosts')).toBeNull()
    expect(listTargets).toHaveBeenCalledTimes(2)
  })
})
