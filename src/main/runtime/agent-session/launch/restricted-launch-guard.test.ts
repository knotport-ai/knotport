import { expect, it, vi } from 'vitest'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { CLAUDE_STRUCTURED_AGENT } from '../../../claude/structured/claude-structured-agent-definition'
import { CODEX_STRUCTURED_AGENT } from '../../../codex/structured/launch/codex-structured-agent-definition'
import type { AgentSandboxLaunchOptions } from '../../../security/universal-agent-sandbox'
import { composeStructuredLaunch } from './structured-agent-launch-composition'

const guard = vi.hoisted(() => ({ prepare: vi.fn(async () => {}) }))
vi.mock('../../../security/workspace-sandbox-guard', async (original) => ({
  ...(await original<object>()),
  prepareWorkspaceSandbox: guard.prepare
}))

const definitions = { claude: CLAUDE_STRUCTURED_AGENT, codex: CODEX_STRUCTURED_AGENT }

async function launch(
  agent: 'claude' | 'codex',
  sessionId: string,
  policy: AgentSandboxLaunchOptions
) {
  guard.prepare.mockClear()
  const record = agentSessionRecordFixture({
    sessionId,
    provider: agent,
    ...(agent === 'codex'
      ? {
          accountHome: { variable: 'CODEX_HOME', path: '/synthetic/accounts/codex' },
          providerHandle: null
        }
      : {})
  })
  const resolve = composeStructuredLaunch(
    definitions[agent],
    {
      store: {
        selectWritableRecord: () => ({ kind: 'writable', record }),
        requireWritableRecord: () => record,
        pinLaunchDirectory: async () => record
      },
      resolveWorkspacePath: async () => '/repos/one',
      resolveBaseEnvironment: async () => ({}),
      resolveAgentEnvironment: async () => ({}),
      resolveSessionSandbox: async () => ({ sessionId, ...policy })
    },
    async () => ({ launch: {}, env: {}, inheritedEnvToDelete: [] })
  )
  await resolve({
    identity: {
      sessionId,
      agent,
      workspaceId: record.location.workspaceId,
      hostId: record.location.executionHostId,
      providerHandle: null
    },
    spawnToken: 'test'
  })
}

it.runIf(process.platform !== 'win32').each(['claude', 'codex'] as const)(
  "prepares the guard before a %s bot answers someone else, on a build that runs the owner's chats natively",
  async (agent) => {
    await launch(agent, 'shared-chat', {
      actsFor: 'non_owner',
      profile: 'confined-chat'
    })
    expect(guard.prepare).toHaveBeenCalledOnce()
  }
)

it.each(['claude', 'codex'] as const)(
  "leaves the owner's own %s chat free of the guard",
  async (agent) => {
    await launch(agent, 'owner-chat', { actsFor: 'owner' })
    expect(guard.prepare).not.toHaveBeenCalled()
  }
)
