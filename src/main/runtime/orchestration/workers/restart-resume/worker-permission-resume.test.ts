import { createWorkerTerminalBinder } from '../../../rpc/methods/orchestration/worker/start/placement/worker-placement-topology'
import { EXISTING_WORKTREE_SETUP } from '../../../rpc/methods/orchestration/worker/start/placement/worker-start-agent-placement'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { afterEach, expect, it, vi } from 'vitest'
import { agentPermissionArgs } from '../../../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { resolveAgentStartupPlanInputs } from '../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { buildAgentStartupPlan } from '../../../../../shared/agent-launch/startup/tui-agent-startup'
import type { SleepingAgentLaunchConfig } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../../../../shared/security/agent-capability-env'
import { withOrchestrationWorkerTerminalSandbox } from '../../../../security/worker-terminal-sandbox'
import { KnotportRuntimeService } from '../../../knotport-runtime'
import { AgentSessionResumeClaims } from '../../../session-lifecycle/projection/agent-session-resume-claims'
import { reopenWorkerTerminal } from '../../../rpc/methods/orchestration/worker/follow-up/worker-follow-up-placement'
import { recordCreatedWorkerTerminalCustody } from '../../../rpc/methods/orchestration/worker/start/placement/created-worker-terminal-custody'
import { OrchestrationDb } from '../../db/orchestration-db'
import {
  readWorkerResumeSession,
  recordWorkerResumeSession
} from '../../db/dispatch-context/worker-follow-up-lineage'
import { planWorkerLaunch } from '../launch/worker-launch-plan'
import { workerRecipe, workerResumeRecipe } from '../launch/worker-resume-recipe'
import { seedLostWorker } from './lost-worker.test-fixture'

let db: OrchestrationDb
afterEach(() => db.close())
const worktreeId = 'repo::/tmp/repo'
const paneKey = 'tab_lost:cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const providerSession = { key: 'session_id', id: 'thread-1' } as const

function fixture() {
  db = new OrchestrationDb(':memory:')
  const dispatchId = seedLostWorker(db, 'working')
  const read = () => readWorkerResumeSession(db.getWorkerTerminalResourceByOwner(dispatchId))!
  let actual: SleepingAgentLaunchConfig | undefined
  const create = vi.fn(
    async (
      _id: string,
      _activate: boolean,
      _after: unknown,
      opts: { launchConfig: SleepingAgentLaunchConfig; command: string }
    ) => {
      actual = opts.launchConfig
      return {
        tab: {
          parentTabId: 'tab_lost',
          leafId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          terminal: 'new',
          status: 'ready',
          ptyId: 'pty'
        }
      }
    }
  )
  const closeTerminal = vi.fn(async () => ({ handle: 'new', tabId: 'tab_lost', ptyKilled: true }))
  const host = Object.assign(Object.create(KnotportRuntimeService.prototype), {
    store: { getSettings: () => ({ agentCmdOverrides: { codex: 'ignored-command' } }) },
    agentSessionResumeClaims: new AgentSessionResumeClaims({
      reported: () => false,
      watchExit: () => () => {}
    }),
    resolveTerminalWorkspaceLaunchScope: async () => ({ connectionId: null, path: '/tmp' }),
    resolveAgentLaunchRuntime: () => ({ platform: 'darwin', pty: {} }),
    getWorkspaceSessionForWorktree: () => ({}),
    readPaneAgentIdentity: () => null,
    isProviderSessionLiveInAnotherPane: async () => false,
    hydrateHeadlessMobileSessionTabsFromWorkspaceSession: () => {},
    createRuntimeOwnedMobileSessionTerminal: create,
    getTerminalPaneKey: () => paneKey,
    getTerminalProcessIncarnation: () => 'pty-new',
    getOrchestrationDispatchAuthority: () => null,
    getLaunchStatementForPaneKey: () => actual,
    closeTerminal
  })
  function release() {
    db.completeDispatch(dispatchId)
    db.db
      .prepare(
        "UPDATE worker_terminal_resources SET ownership_state='released',release_state='released' WHERE owner_dispatch_id=?"
      )
      .run(dispatchId)
  }
  return { host, read, create, dispatchId, closeTerminal, release }
}

async function restoreInPlace(
  host: ReturnType<typeof fixture>['host'],
  dispatchId: string,
  session: NonNullable<ReturnType<typeof readWorkerResumeSession>>
) {
  const worker = {
    db,
    dispatchId,
    session,
    kind: 'restart',
    signal: new AbortController().signal
  } as const
  host.terminalWorkerRestartResume = {
    paneCustody: async () => worker,
    checkRestoredPane: vi.fn()
  }
  const workspace = {
    sleepingAgentSessionsByPaneKey: {
      [paneKey]: { ...session, origin: 'live', worktreeId, paneKey }
    }
  }
  host.getWorkspaceSessionForWorktree = () => workspace
  await host.materializePendingMobileSessionTerminal(
    worktreeId,
    { parentTabId: 'tab_lost', leafId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
    { sessionId: 'resume' }
  )
  host.getWorkspaceSessionForWorktree = () => ({})
  host.agentSessionResumeClaims = new AgentSessionResumeClaims({
    reported: () => false,
    watchExit: () => () => {}
  })
}

it.each([
  ['codex', 'ask'],
  ['codex', 'full-access'],
  ['claude', 'ask'],
  ['claude', 'full-access'],
  ['dsh', 'full-access']
] as const)(
  'compiles %s %s for startup, retry, in-place recovery and follow-up',
  async (agent, mode) => {
    const { host, read, create, dispatchId, release } = fixture()
    const inputs = resolveAgentStartupPlanInputs({
      agent,
      settings: { agentPermissionDefault: mode },
      platform: 'darwin',
      isRemote: false,
      shell: 'posix'
    })
    const start = buildAgentStartupPlan({ ...inputs, prompt: '', allowEmptyPromptLaunch: true })!
    const launch = await withOrchestrationWorkerTerminalSandbox(
      {
        launchSource: 'orchestration',
        command: start.launchCommand,
        launchConfig: start.launchConfig,
        env: start.env
      },
      '/tmp',
      'darwin',
      false,
      { id: agent },
      { sessionId: dispatchId, actsFor: 'owner', principalKind: 'worker' },
      inputs.nativePermissionChoice
    )
    expect(launch.launchConfig.workerPermission).toBe(mode)
    const resource = db.getWorkerTerminalResourceByOwner(dispatchId)!
    const capture = {
      agent,
      providerSession,
      paneKey,
      processIncarnation: resource.process_incarnation!,
      observedAt: 1
    }
    recordWorkerResumeSession(db, resource.id, {
      ...capture,
      launchConfig: {
        ...launch.launchConfig,
        agentEnv: {
          ...launch.launchConfig.agentEnv,
          [AGENT_CAPABILITY_TOKEN_ENV]: 'discard',
          KNOTPORT_TERMINAL_HANDLE: 'discard'
        }
      }
    })
    recordWorkerResumeSession(db, resource.id, capture)
    const session = read()
    expect(session.launchConfig?.agentEnv).toEqual(launch.launchConfig.agentEnv)
    const recipe = workerResumeRecipe(session)!
    expect(recipe.workerPermission).toBe(
      agent === 'codex' && mode === 'full-access' ? 'saved-thread' : mode
    )
    await restoreInPlace(host, dispatchId, session)
    expect(create.mock.calls[0][3].launchConfig.workerPermission).toBe(recipe.workerPermission)
    expect(create.mock.calls[0][3].command).not.toContain('ignored-command')
    release()
    const next = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 8,
      taskRunId: db.getDispatchContextById(dispatchId)!.run_id,
      taskSpec: 'continue',
      startOptions: { agent },
      followUpOf: dispatchId
    })
    const id = next.dispatch.id
    const custody = { kind: 'follow-up', dispatchId: id, db, ownerId: dispatchId, session } as const
    const resumed = await reopenWorkerTerminal(host, worktreeId, custody, id)
    expect(resumed?.handle).toBe('new')
    const command = create.mock.calls[1][3].command
    if (agent === 'codex' && mode === 'full-access') {
      expect(command).not.toContain('--dangerously-bypass')
    } else if (agent !== 'dsh') {
      expect(command).toContain(agentPermissionArgs(agent, mode).split(' ')[0])
    }
    recordCreatedWorkerTerminalCustody(
      host,
      { db, dispatchId: id, worktreeId, terminalHandle: 'new', resumedPane: resumed?.resumedPane },
      true
    )
    db.db
      .prepare('UPDATE dispatch_contexts SET retry_of_dispatch_id=? WHERE id=?')
      .run(dispatchId, id)
    expect(
      planWorkerLaunch({ db, dispatchId: id, runtime: host, launch: {} }, agent, false).preferences
        ?.mode
    ).toBe(mode)
  }
)

it('defers to Codex saved thread state on both restore paths after a Full launch', async () => {
  const { host, read, create, dispatchId, release } = fixture()
  const config = {
    workerPermission: 'full-access',
    agentArgs: `--model test-model ${agentPermissionArgs('codex', 'full-access')}`,
    agentEnv: {}
  }
  db.db
    .prepare('UPDATE worker_terminal_resources SET resume_session=? WHERE owner_dispatch_id=?')
    .run(
      JSON.stringify({ agent: 'codex', connectionId: null, providerSession, launchConfig: config }),
      dispatchId
    )
  await restoreInPlace(host, dispatchId, read())
  release()
  const worker = { db, dispatchId, kind: 'manual', session: read() } as const
  await reopenWorkerTerminal(host, worktreeId, worker, 'manual')
  expect(create).toHaveBeenCalledTimes(2)
  for (const [, , , { command, launchConfig }] of create.mock.calls) {
    expect(command).toContain('test-model')
    expect(command).not.toContain('--dangerously-bypass')
    expect(launchConfig.workerPermission).toBe('saved-thread')
  }
})

it('honors a simulated Claude hook downgrade after Full in both restore paths', async () => {
  const { host, read, create, dispatchId, release } = fixture()
  const resource = db.getWorkerTerminalResourceByOwner(dispatchId)!
  const capture = {
    paneKey,
    agent: 'claude',
    providerSession,
    processIncarnation: resource.process_incarnation!,
    observedAt: 1
  }
  recordWorkerResumeSession(db, resource.id, {
    ...capture,
    launchConfig: {
      workerPermission: 'full-access',
      agentArgs: agentPermissionArgs('claude', 'full-access'),
      agentEnv: {}
    }
  })
  expect(workerRecipe(read())?.workerPermission).toBe('full-access')
  recordWorkerResumeSession(db, resource.id, {
    ...capture,
    observedAt: 2,
    providerSession: { ...providerSession, permissionMode: 'default' }
  })
  recordWorkerResumeSession(db, resource.id, { ...capture, observedAt: 3 })
  expect(workerRecipe(read())?.workerPermission).toBe('ask')
  await restoreInPlace(host, dispatchId, read())
  release()
  await reopenWorkerTerminal(
    host,
    worktreeId,
    { kind: 'manual', db, dispatchId, session: read() },
    'manual'
  )
  expect(create).toHaveBeenCalledTimes(2)
  for (const [, , , { command, launchConfig }] of create.mock.calls) {
    expect(command).toContain('--permission-mode')
    expect(command).not.toContain('--dangerously-skip-permissions')
    expect(launchConfig.workerPermission).toBe('ask')
  }
})

it.each(['revoked', 'mismatch'])(
  'closes a manual reopen on %s before returning the handle',
  async (reason) => {
    const { host, read, dispatchId, release, closeTerminal, create } = fixture()
    release()
    const worker = { kind: 'manual', db, dispatchId, session: read() } as const
    host.getLaunchStatementForPaneKey = () => {
      if (reason === 'revoked') {
        return worker.session.launchConfig
      }
      return { ...worker.session.launchConfig, workerPermission: 'full-access' }
    }
    const spawn = create.getMockImplementation()!
    create.mockImplementation(async (...args) => {
      const result = await spawn(...args)
      if (reason === 'revoked') {
        db.db
          .prepare("UPDATE dispatch_contexts SET capability_revoked_at='revoked' WHERE id=?")
          .run(dispatchId)
      }
      return result
    })
    await expect(reopenWorkerTerminal(host, worktreeId, worker, 'manual')).rejects.toThrow(
      /fresh worker/
    )
    expect(closeTerminal).toHaveBeenCalledWith('new')
  }
)

it('rejects changed sleeping launch evidence before creating a manual resume', async () => {
  const { host, read, create, dispatchId, release } = fixture()
  release()
  const session = read()
  const conflicting = {
    ...session,
    origin: 'live',
    worktreeId,
    paneKey,
    launchConfig: {
      workerPermission: 'full-access',
      agentArgs: agentPermissionArgs('codex', 'full-access'),
      agentEnv: {}
    }
  }
  host.getWorkspaceSessionForWorktree = () => ({
    sleepingAgentSessionsByPaneKey: { [paneKey]: conflicting }
  })
  await expect(
    reopenWorkerTerminal(host, worktreeId, { db, dispatchId, session, kind: 'manual' }, 'manual')
  ).rejects.toThrow(/create_failed/)
  expect(create).not.toHaveBeenCalled()
})

it.each([
  ['ask', 'full-access'],
  ['full-access', 'ask']
] as const)('intersects a %s retry with its current %s parent', (recorded, parent) => {
  const { dispatchId, host } = fixture()
  db.db
    .prepare(
      "UPDATE worker_terminal_resources SET resume_session=json_set(resume_session,'$.launchConfig.workerPermission',?,'$.launchConfig.agentArgs',?) WHERE owner_dispatch_id=?"
    )
    .run(recorded, agentPermissionArgs('codex', recorded), dispatchId)
  const next = seedLostWorker(db, 'working', 1)
  db.db
    .prepare(
      "UPDATE dispatch_contexts SET retry_of_dispatch_id=?, creator_knotport_session_id='parent' WHERE id=?"
    )
    .run(dispatchId, next)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this host only supplies the current parent's permission and location.
  setStructuredAgentSessionHost({
    deps: {
      agents: { definition: () => ({}) },
      adapter: {},
      store: {
        getRecord: () => ({
          sessionId: 'parent',
          provider: 'codex',
          permissionMode: parent,
          location: { executionHostId: 'local', wslDistro: null }
        })
      }
    },
    reads: { childLaunchPermissionMode: () => parent }
  } as never)
  try {
    const plan = planWorkerLaunch(
      { runtime: host, db, dispatchId: next, launch: {} },
      'codex',
      false
    )
    expect(plan.sandbox.actsFor).toBe('owner')
    expect(plan.binding?.mode).toBe('ask')
    host.getLaunchStatementForPaneKey = () => ({ workerPermission: 'full-access' })
    expect(() =>
      recordCreatedWorkerTerminalCustody(
        host,
        { db, dispatchId: next, worktreeId, terminalHandle: 'new', launchBinding: plan.binding },
        true
      )
    ).toThrow(/authority_changed/)
    expect(host.closeTerminal).toHaveBeenCalledWith('new')
  } finally {
    setStructuredAgentSessionHost(null)
  }
})

it('reopens a completed transcript with separate completion and capability close times', async () => {
  const { host, dispatchId, release, read } = fixture()
  release()
  db.db
    .prepare(
      "UPDATE dispatch_contexts SET completed_at='2026-01-01T00:00:00.000Z', capability_revoked_at='2026-01-01T00:00:00.001Z' WHERE id=?"
    )
    .run(dispatchId)
  const resumed = await reopenWorkerTerminal(
    host,
    worktreeId,
    { db, dispatchId, session: read(), kind: 'manual' },
    'manual'
  )
  expect(resumed?.handle).toBe('new')
  expect(db.getDispatchContextById(dispatchId)?.capability_revoked_at).toBe(
    '2026-01-01T00:00:00.001Z'
  )
})

it('rejects an abandoned transcript even with identical completion and revocation times', async () => {
  const { host, dispatchId, create, read } = fixture()
  db.abandonWorkerDispatch(dispatchId, 'test')
  db.db
    .prepare(
      "UPDATE worker_terminal_resources SET ownership_state='released',release_state='released' WHERE owner_dispatch_id=?"
    )
    .run(dispatchId)
  const row = db.getDispatchContextById(dispatchId)!
  expect(row.completed_at).toEqual(row.capability_revoked_at)
  await expect(
    reopenWorkerTerminal(
      host,
      worktreeId,
      { db, dispatchId, session: read(), kind: 'manual' },
      'manual'
    )
  ).rejects.toThrow(/create_failed/)
  expect(create).not.toHaveBeenCalled()
})

it.each([
  'revoked',
  'downgrade',
  'changed owner',
  'changed recipe',
  'replacement',
  'source revoked'
])('refuses a follow-up when readiness ends with %s', async (change) => {
  const { host, dispatchId, read, release, closeTerminal } = fixture()
  const session = {
    ...read(),
    agent: 'claude',
    launchConfig: {
      workerPermission: 'full-access',
      agentArgs: agentPermissionArgs('claude', 'full-access'),
      agentEnv: {}
    }
  }
  db.db
    .prepare('UPDATE worker_terminal_resources SET resume_session=? WHERE owner_dispatch_id=?')
    .run(JSON.stringify({ ...session, connectionId: null }), dispatchId)
  release()
  const next = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: 8,
    taskRunId: db.getDispatchContextById(dispatchId)!.run_id,
    taskSpec: 'continue',
    startOptions: { agent: 'claude' },
    followUpOf: dispatchId
  })
  const id = next.dispatch.id
  db.db
    .prepare("UPDATE dispatch_contexts SET creator_knotport_session_id='parent' WHERE id=?")
    .run(id)
  host.ensureStructuredAgentSessionHost = async () => {}
  let permissionMode = 'full-access'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the test only needs creator location and its current approval setting.
  setStructuredAgentSessionHost({
    deps: {
      agents: { definition: () => ({}) },
      adapter: {},
      store: {
        getRecord: () => ({
          sessionId: 'parent',
          provider: 'claude',
          permissionMode,
          location: { executionHostId: 'local', wslDistro: null }
        })
      }
    },
    reads: { childLaunchPermissionMode: () => permissionMode }
  } as never)
  try {
    const resumed = await reopenWorkerTerminal(
      host,
      worktreeId,
      { kind: 'follow-up', db, dispatchId: id, ownerId: dispatchId, session: read() },
      id
    )
    const setupStage = {
      db,
      dispatchId: id,
      worktreeId,
      terminalHandle: 'new',
      resumedPane: resumed!.resumedPane,
      setup: EXISTING_WORKTREE_SETUP,
      effects: []
    }
    recordCreatedWorkerTerminalCustody(host, setupStage, true)
    const bind = createWorkerTerminalBinder({
      runtime: host,
      setupStage,
      authority: undefined,
      external: false,
      sleptProcessIncarnation: undefined,
      retained: undefined
    })
    if (change === 'revoked') {
      db.db
        .prepare("UPDATE dispatch_contexts SET capability_revoked_at='revoked' WHERE id=?")
        .run(id)
    }
    if (change === 'source revoked') {
      db.db
        .prepare(
          "UPDATE dispatch_contexts SET capability_revoked_at='2099-01-01T00:00:00.000Z' WHERE id=?"
        )
        .run(dispatchId)
    }
    if (change === 'changed owner') {
      db.db
        .prepare("UPDATE dispatch_contexts SET starter_person='account:other' WHERE id=?")
        .run(dispatchId)
    }
    if (change === 'changed recipe') {
      db.db
        .prepare(
          'UPDATE worker_terminal_resources SET resume_session=NULL WHERE owner_dispatch_id=?'
        )
        .run(dispatchId)
    }
    if (change === 'downgrade') {
      permissionMode = 'ask'
    }
    if (change === 'replacement') {
      host.getTerminalProcessIncarnation = () => 'replacement'
    }
    expect(bind).toThrow()
    expect(db.getDispatchContextById(id)?.assignee_handle).toBeNull()
    expect(closeTerminal).toHaveBeenCalledTimes(change === 'replacement' ? 0 : 1)
    if (change === 'revoked') {
      expect(() =>
        db.prepareStartingWorkerAuthority({
          dispatchId: id,
          handle: 'new',
          paneKey,
          processIncarnation: 'pty-new',
          worktreeId,
          effects: [],
          setupState: 'not_applicable',
          terminalOwnership: 'created'
        })
      ).toThrow(/not starting/)
      expect(db.getDispatchContextById(id)?.capability_revoked_at).toBe('revoked')
    }
  } finally {
    setStructuredAgentSessionHost(null)
  }
})

it('requires an explicit owner stamp for connector worker launch and transcript recovery', async () => {
  const { host, dispatchId, release, read, create } = fixture()
  const plan = () => planWorkerLaunch({ runtime: host, db, dispatchId, launch: {} }, 'codex', false)
  const stamp = db.db.prepare(
    "UPDATE dispatch_contexts SET creator_turn_source='connector',acts_for=? WHERE id=?"
  )
  stamp.run(JSON.stringify([{ kind: 'owner' }]), dispatchId)
  expect(plan().sandbox.actsFor).toBe('owner')
  stamp.run(null, dispatchId)
  expect(plan().sandbox.actsFor).toBe('non_owner')
  release()
  await expect(
    reopenWorkerTerminal(
      host,
      worktreeId,
      { db, dispatchId, session: read(), kind: 'manual' },
      'manual'
    )
  ).rejects.toThrow(/create_failed/)
  expect(create).not.toHaveBeenCalled()
})
