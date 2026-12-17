import type { OrchestrationDb } from '../../db/orchestration-db'
import { agentPermissionArgs } from '../../../../../shared/agent-launch/permissions/tui-agent-permission-choice'

export function seedLostWorker(
  d: OrchestrationDb,
  presence: 'working' | 'resting' | 'prompt',
  index = 0
): string {
  const suffix = index === 0 ? '' : String(index)
  const run = d.createRun({
    objective: 'reboot',
    coordinatorHandle: 'term_coordinator',
    coordinatorPaneKey: 'tab_c:leaf_c'
  })
  const task = d.createTask({ spec: 'keep working', runId: run.id })
  const { dispatch } = d.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: Number.MAX_SAFE_INTEGER,
    taskId: task.id,
    startOptions: { topology: 'current', agent: 'codex' }
  })
  d.prepareStartingWorkerAuthority({
    dispatchId: dispatch.id,
    handle: `term_lost${suffix}`,
    paneKey: `tab_lost:leaf_lost${suffix}`,
    processIncarnation: 'pty-lost:11111111-1111-4111-8111-111111111111',
    worktreeId: 'repo::/tmp/repo',
    setupState: 'not_applicable',
    effects: [],
    terminalOwnership: 'created'
  })
  d.markWorkerDispatchReady(dispatch.id)
  d.db
    .prepare('UPDATE worker_terminal_resources SET resume_session = ? WHERE owner_dispatch_id = ?')
    .run(
      JSON.stringify({
        agent: 'codex',
        providerSession: { key: 'session_id', id: 'thread-1' },
        connectionId: null,
        launchConfig: {
          agentArgs: agentPermissionArgs('codex', 'ask'),
          agentEnv: {},
          workerPermission: 'ask'
        }
      }),
      dispatch.id
    )
  d.db
    .prepare('INSERT INTO worker_presence (dispatch_id, presence, generation) VALUES (?, ?, 1)')
    .run(dispatch.id, presence)
  return dispatch.id
}
