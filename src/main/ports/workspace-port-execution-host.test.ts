import { describe, expect, it, vi } from 'vitest'
import {
  scanWorkspacePortsOnExecutionHost,
  SSH_PORT_SCAN_UNSUPPORTED_REASON
} from './workspace-port-execution-host'

describe('scanWorkspacePortsOnExecutionHost', () => {
  it('sets structured unsupportedCode for direct SSH hosts without inferring it for other failures', async () => {
    const getLocalProbes = vi.fn(async () => [])
    const sshResult = await scanWorkspacePortsOnExecutionHost('ssh:devbox', { getLocalProbes })
    expect(sshResult.unsupportedCode).toBe('ssh-direct-host')
    expect(sshResult.unavailableReason).toBe(SSH_PORT_SCAN_UNSUPPORTED_REASON)

    const remoteResult = await scanWorkspacePortsOnExecutionHost('runtime:env-1', {
      getLocalProbes
    })
    expect(remoteResult.unsupportedCode).toBeUndefined()
    expect(remoteResult.unavailableReason).toBeTruthy()
  })
})
