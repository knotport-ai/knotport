import { describe, expect, it } from 'vitest'
import { sessionWorkerState } from './session-worker-state'

const EXITED = { verdict: 'exited', source: 'execution_host' } as const
const LOCAL = { kind: 'local', id: 'local' } as const

describe('sessionWorkerState', () => {
  it('reads a start whose agent exited before confirming it as failed, never as still running', () => {
    expect(
      sessionWorkerState(
        { outcome: 'in_progress', liveness: EXITED, host: LOCAL },
        { workerState: 'start_unknown', agentTerminalHandle: 'structworker_a' }
      )
    ).toBe('failed')
  })

  it('reads a started worker whose agent exited without reporting as stopped', () => {
    expect(
      sessionWorkerState(
        { outcome: 'in_progress', liveness: EXITED, host: LOCAL },
        { workerState: 'ready', agentTerminalHandle: 'structworker_a' }
      )
    ).toBe('stopped')
  })
})
