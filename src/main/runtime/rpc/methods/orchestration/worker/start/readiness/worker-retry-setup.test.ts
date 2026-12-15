import { describe, expect, it } from 'vitest'
import { planWorkerSetupRetry } from './worker-retry-setup'

const workspace = 'fixture::/worker'

const prior = {
  state: 'failed' as const,
  setup_state: 'failed',
  worktree_id: workspace,
  effects: JSON.stringify([
    { kind: 'worktree', id: workspace, workspaceInstanceId: 'created-instance' },
    { kind: 'setup', effective: 'run', startupPolicy: 'wait-for-setup', state: 'failed' }
  ])
}

describe('retrying a worker with required Setup', () => {
  it('refuses automatic or skip retries and admits an explicit rerun for the original instance', () => {
    expect(() => planWorkerSetupRetry({}, prior, workspace)).toThrow(/--setup run/)
    expect(() => planWorkerSetupRetry({ setup: 'skip' }, prior, workspace)).toThrow(/--setup run/)
    expect(planWorkerSetupRetry({ setup: 'run' }, prior, workspace)).toMatchObject({
      worktreeId: workspace,
      instanceId: 'created-instance'
    })
    expect(() => planWorkerSetupRetry({ setup: 'run' }, prior, 'another')).toThrow(
      /could not be verified/
    )
  })

  it('leaves no-setup and proven-success retries alone', () => {
    expect(planWorkerSetupRetry({}, { ...prior, effects: '[]' }, workspace)).toBeUndefined()
    expect(
      planWorkerSetupRetry({}, { ...prior, setup_state: 'succeeded' }, workspace)
    ).toBeUndefined()
  })

  it('refuses to replay an unsettled Setup', () => {
    const pending = {
      ...prior,
      setup_state: 'running',
      effects: prior.effects.replace('"failed"', '"running"')
    }
    expect(() => planWorkerSetupRetry({ setup: 'run' }, pending, workspace)).toThrow(
      /no confirmed outcome/
    )
    expect(() => planWorkerSetupRetry({}, { ...pending, state: 'stopped' }, workspace)).toThrow(
      /--setup run/
    )
  })
})
