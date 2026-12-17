import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../shared/security/agent-capability-env'
import { RuntimeRestartWait } from './runtime-restart-wait'
import { RuntimeSourceFence } from './runtime-source-fence'
import { RuntimeClientError } from './types'
import { sendLocalRuntimeRequest } from './local-runtime-send'

it.each([true, false])(
  'reports an unavailable injected broker without guessing that the app exited (probe=%s)',
  async (probe) => {
    const profile = mkdtempSync(join(tmpdir(), 'kp-broker-'))
    try {
      vi.stubEnv(
        AGENT_RPC_ENDPOINT_ENV,
        process.platform === 'win32'
          ? `\\\\.\\pipe\\kp-gone-${process.pid}`
          : join(profile, 'gone.sock')
      )
      vi.stubEnv(AGENT_CAPABILITY_TOKEN_ENV, 'test-only')
      const recover = vi.fn()
      const fence = new RuntimeSourceFence(
        probe ? { sourceId: 'source', incarnation: 'previous' } : null,
        async () => {
          throw new RuntimeClientError('runtime_unavailable', 'broker unavailable')
        }
      )
      await expect(
        sendLocalRuntimeRequest({
          userDataPath: profile,
          restartWait: new RuntimeRestartWait(profile),
          fence,
          method: 'orchestration.workerStart',
          params: {},
          timeoutMs: 1000,
          envelope: {},
          recover
        })
      ).rejects.toMatchObject({
        code: 'runtime_unavailable',
        data: { requestSent: false },
        message: expect.stringMatching(/agent broker/i)
      })
      expect(recover).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      rmSync(profile, { recursive: true, force: true })
    }
  }
)
