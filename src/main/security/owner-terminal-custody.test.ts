import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { resolveAgentStartupPlanInputs } from '../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { buildAgentStartupPlan } from '../../shared/agent-launch/startup/tui-agent-startup'
import { reserveOrdinaryWorkerLaunch } from './ordinary-owner-execution'
import { ordinaryWorkerTerminalPermission } from './ordinary-worker-terminal-permissions'
import { withOrchestrationWorkerTerminalSandbox } from './worker-terminal-sandbox'

const desktop = vi.hoisted(() => ({ resources: '' }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({
    getVersion: () => '0.1.0-preview.6',
    getAppPath: () => desktop.resources,
    getPath: () => desktop.resources
  }),
  hasAppEnvironment: () => true
}))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => desktop.resources,
  isPackagedDesktop: () => true
}))
vi.mock('../startup/profile-startup/packaged-preview-identity', () => ({
  readPackagedPreviewMetadata: () => ({ macFixedAcceptance: 'preview' })
}))

function plan(agent: 'codex' | 'claude' | 'grok' | 'pi', choice: 'ask' | 'full-access') {
  const input = resolveAgentStartupPlanInputs({
    agent,
    settings: { agentPermissionDefault: choice },
    platform: 'darwin',
    shell: 'posix',
    isRemote: false
  })
  const compiled = buildAgentStartupPlan({ ...input, prompt: '', allowEmptyPromptLaunch: true })!
  const launch = {
    launchSource: 'orchestration',
    command: compiled.launchCommand,
    env: { ...compiled.env, HOME: desktop.resources, PATH: '/usr/bin:/bin' },
    launchConfig: compiled.launchConfig
  }
  return { choice: input.nativePermissionChoice, launch, agent: { id: agent } }
}

it.each([
  ['codex', 'ask'],
  ['codex', 'full-access'],
  ['claude', 'ask'],
  ['grok', 'ask']
] as const)(
  'uses the host-compiled %s %s without Guard or forwarding shims',
  async (provider, mode) => {
    const home = (desktop.resources = await mkdtemp(join(tmpdir(), 'owner-terminal-mode-')))
    try {
      const { launch, agent, choice } = plan(provider, mode)
      const sessionId = provider + mode
      const used = vi.fn()
      reserveOrdinaryWorkerLaunch(
        sessionId,
        () => true,
        used,
        (actual) => actual === mode
      )
      const sandbox = { sessionId, principalKind: 'worker', actsFor: 'owner' } as const
      expect(
        ordinaryWorkerTerminalPermission(
          agent,
          launch.launchConfig,
          launch.command,
          launch.env,
          'darwin',
          choice
        )
      ).toBe(mode)
      const result = await withOrchestrationWorkerTerminalSandbox(
        launch,
        home,
        'darwin',
        false,
        agent,
        sandbox,
        choice
      )
      expect(result.env).not.toHaveProperty('KNOTPORT_GUARD_BIN')
      expect(result.env).not.toHaveProperty('KNOTPORT_RUNTIME_SHIM_DIR')
      expect(result.env.PATH).toBe('/usr/bin:/bin')
      expect(used).toHaveBeenCalledOnce()
      // Replaying a compiled command after its one-shot proof was consumed remains protected.
      await expect(
        withOrchestrationWorkerTerminalSandbox(
          launch,
          home,
          'darwin',
          false,
          agent,
          { ...sandbox, ordinaryWorkerRequested: true },
          choice
        )
      ).rejects.toThrow(/reservation expired/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
)

it('rejects partial approval flags, a prompt pretending to select Ask, and a lowered or revoked grant', async () => {
  const home = (desktop.resources = await mkdtemp(join(tmpdir(), 'owner-terminal-denied-')))
  try {
    const { launch, choice, agent } = plan('codex', 'ask')
    expect(
      ordinaryWorkerTerminalPermission(
        agent,
        launch.launchConfig,
        'codex -s read-only -a on-request',
        launch.env,
        'darwin',
        choice
      )
    ).toBeUndefined()
    expect(
      ordinaryWorkerTerminalPermission(
        agent,
        launch.launchConfig,
        'codex -- "-a on-request -s read-only -c approvals_reviewer=user"',
        launch.env,
        'darwin',
        choice
      )
    ).toBeUndefined()
    expect(
      ordinaryWorkerTerminalPermission(
        agent,
        launch.launchConfig,
        launch.command,
        launch.env,
        'darwin'
      )
    ).toBeUndefined()
    const used = vi.fn()
    const full = plan('codex', 'full-access')
    const permitAskOnly = {
      sessionId: 'lowered',
      principalKind: 'worker',
      actsFor: 'owner'
    } as const
    reserveOrdinaryWorkerLaunch(
      permitAskOnly.sessionId,
      () => true,
      used,
      (mode) => mode === 'ask'
    )
    await expect(
      withOrchestrationWorkerTerminalSandbox(
        full.launch,
        home,
        'darwin',
        false,
        full.agent,
        permitAskOnly,
        full.choice
      )
    ).rejects.toThrow(/authority changed/)
    const revoked = { ...permitAskOnly, sessionId: 'revoked' }
    reserveOrdinaryWorkerLaunch(revoked.sessionId, () => false, used)
    await expect(
      withOrchestrationWorkerTerminalSandbox(launch, home, 'darwin', false, agent, revoked, choice)
    ).rejects.toThrow(/authority changed/)
    const pi = plan('pi', 'ask')
    const unavailable = { ...permitAskOnly, sessionId: 'no-native-ask' }
    reserveOrdinaryWorkerLaunch(unavailable.sessionId, () => true, used)
    await expect(
      withOrchestrationWorkerTerminalSandbox(
        pi.launch,
        home,
        'darwin',
        false,
        pi.agent,
        unavailable,
        pi.choice
      )
    ).rejects.toThrow(/cannot enforce native Ask/)
    expect(used).not.toHaveBeenCalled()
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
