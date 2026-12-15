import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { resolveAgentStartupPlanInputs } from '../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { buildAgentStartupPlan } from '../../shared/agent-launch/startup/tui-agent-startup'
import { ordinaryWorkerTerminalPermission } from './ordinary-worker-terminal-permissions'
import { withOrchestrationWorkerTerminalSandbox } from './worker-terminal-sandbox'

const desktop = vi.hoisted(() => ({ resources: '' }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({
    getVersion: () => '0.1.2',
    getAppPath: () => desktop.resources,
    getPath: () => desktop.resources
  }),
  hasAppEnvironment: () => true
}))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => desktop.resources,
  isPackagedDesktop: () => true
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
  'uses the host-compiled %s %s natively for verified local owner workers without Guard or forwarding shims',
  async (provider, mode) => {
    const home = (desktop.resources = await mkdtemp(join(tmpdir(), 'owner-terminal-mode-')))
    try {
      const { launch, agent, choice } = plan(provider, mode)
      const sessionId = provider + mode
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
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
)

it('rejects partial approval flags, a prompt pretending to select Ask, and agents that cannot enforce Ask', async () => {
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
    const pi = plan('pi', 'ask')
    await expect(
      withOrchestrationWorkerTerminalSandbox(
        pi.launch,
        home,
        'darwin',
        false,
        pi.agent,
        { sessionId: 'no-native-ask', principalKind: 'worker', actsFor: 'owner' },
        pi.choice
      )
    ).rejects.toThrow(/cannot enforce native Ask/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
