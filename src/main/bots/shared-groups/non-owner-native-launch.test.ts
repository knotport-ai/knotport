import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { agentSessionRecordFixture } from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { AcpLaunchSpec } from '../../acp/launch/acp-launch-contract'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { antigravityHostAccountHome } from '../../antigravity/antigravity-host-acp'
import { CLAUDE_STRUCTURED_AGENT } from '../../claude/structured/claude-structured-agent-definition'
import { CODEX_STRUCTURED_AGENT } from '../../codex/structured/launch/codex-structured-agent-definition'
import { GEMINI_LAUNCH_SPEC } from '../../gemini/gemini-acp-launch-spec'
import { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import {
  createAcpStructuredLaunchResolver,
  createClaudeStructuredLaunchResolver,
  createCodexStructuredLaunchResolver,
  TEST_SPAWN_TOKEN
} from '../../runtime/agent-session/launch/structured-agent-launch-composition.test-support'
import {
  assertConfinedBotAgentSupported,
  enforcesToolConfinement,
  isToolBlockedByPolicy,
  resolveTurnToolPolicy
} from './non-owner-tool-policy'

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const SESSION_ID = 'bot-group-member-1-confined-abcdef012345'
const identity: AgentRunFrozenIdentity = {
  conversation_id: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455'),
  trigger_message_id: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff'),
  trigger_message_sequence: 1,
  bot_id: BotIdSchema.parse('bot_native_test'),
  owner_account_id: OWNER_ID,
  requester_account_id: PEER_ID,
  requester_display_name: 'Lin',
  is_owner_request: false,
  is_requester_owner_contact: true,
  trigger_kind: 'mention',
  joined_in: false
}

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'knotport-native-non-owner-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** One launch of a chat held to Lin, in the bot whose home is `botHome`. */
function launchOf(provider: 'claude' | 'codex' | 'antigravity' | 'gemini', accountHome: object) {
  const botHome = join(root, 'bot-home')
  mkdirSync(botHome, { recursive: true })
  const policy = resolveTurnToolPolicy(identity, {
    sandboxRoot: join(root, 'conversations'),
    ownerCwd: botHome
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each caller passes its provider's own account home.
  const record = {
    ...agentSessionRecordFixture(),
    sessionId: SESSION_ID,
    provider,
    providerHandleChain: [],
    accountHome
  } as unknown as ReturnType<typeof agentSessionRecordFixture>
  const resolveSessionEnv = vi.fn(async () => ({ OWNER_SECRET_TOKEN: 'owner-only' }))
  const resolveToolServers = vi.fn(async () => SessionMcpTools.none)
  return {
    policy,
    botHome,
    resolveSessionEnv,
    resolveToolServers,
    sources: {
      store: {
        getRecord: (id: string) => (id === SESSION_ID ? record : null),
        pinLaunchDirectory: vi.fn(async () => record)
      },
      resolveWorkspacePath: async () => botHome,
      confinedSessionPolicy: (id: string) => (id === SESSION_ID ? policy : null),
      resolveInstructions: async () => 'Bot rules',
      resolveSessionEnv,
      resolveToolServers
    },
    request: {
      identity: {
        sessionId: SESSION_ID,
        workspaceId: record.location.workspaceId,
        hostId: record.location.executionHostId,
        agent: provider,
        providerHandle: null
      },
      spawnToken: TEST_SPAWN_TOKEN,
      permissionMode: 'ask' as const
    }
  }
}

describe('a turn for someone other than the owner in a regular build', () => {
  it('keeps its frozen identity while leaving the tools to the model', () => {
    const { policy } = launchOf('claude', {})
    expect(policy).toMatchObject({
      isOwnerRequest: false,
      confined: true,
      requesterAccountId: PEER_ID,
      allowShellExec: true,
      allowLocalFileRead: true,
      allowMcpServers: true,
      allowLocalWorkerDispatch: false,
      disallowedTools: [],
      allowedTools: null,
      actsForAccounts: [PEER_ID]
    })
    expect(enforcesToolConfinement(policy)).toBe(false)
    expect(isToolBlockedByPolicy('Bash', policy)).toBe(false)
    // An explicit workspace sandbox still cuts tools off.
    expect(enforcesToolConfinement(policy, true)).toBe(true)
  })

  it('refuses no backend', () => {
    const { policy } = launchOf('claude', {})
    for (const agent of ['claude', 'codex', 'antigravity', 'openai-dots', 'gemini', 'pi', 'grok']) {
      expect(() => assertConfinedBotAgentSupported(agent, policy)).not.toThrow()
    }
    expect(() => assertConfinedBotAgentSupported('gemini', policy, true)).toThrow(/gemini/)
  })

  it('refuses every tool on a commerce turn, including seller tool names', () => {
    const commerce = resolveTurnToolPolicy(
      { ...identity, trigger_kind: 'ucp_ask', ucp_resource_id: 'res_1' },
      { sandboxRoot: join(root, 'conversations') }
    )
    expect(enforcesToolConfinement(commerce)).toBe(true)
    expect(isToolBlockedByPolicy('bash', commerce)).toBe(true)
    expect(isToolBlockedByPolicy('ucp_catalog_query', commerce)).toBe(true)
  })

  it('launches Claude with its tools, its login and the scenario, and none of the owner’s session env', async () => {
    const home = join(root, 'claude-home')
    mkdirSync(home)
    const chat = launchOf('claude', agentSessionAccountHome(CLAUDE_STRUCTURED_AGENT, home))
    const launch = await createClaudeStructuredLaunchResolver({
      ...chat.sources,
      resolveInheritedEnv: async () => ({ PATH: '/usr/bin', HOME: root }),
      resolveLaunchArgs: () => [],
      resolveCommand: () => ({ command: '/usr/local/bin/claude', prefixArgs: [] }),
      resolveAuthPolicy: () => ({ account: 'system', envOverlay: {} }) as never,
      attachmentDirectory: join(root, 'attachments')
    })(chat.request)

    expect(launch.cwd).toBe(chat.policy.cwd)
    expect(launch.options.tools).toBeUndefined()
    expect(launch.options.disallowedTools ?? []).not.toContain('Bash')
    expect(launch.options.settings).not.toEqual({ disableAllHooks: true })
    expect(launch.options.settingSources).not.toEqual([])
    expect(launch.options.permissionMode).toBe('default')
    expect(launch.options.allowDangerouslySkipPermissions).toBeUndefined()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a launch with instructions always appends them to the preset.
    const prompt = launch.options.systemPrompt as { append: string }
    expect(prompt.append).toContain('Bot rules')
    expect(prompt.append).toContain(
      'Who this conversation is for: "Lin", not verified as your owner.'
    )
    expect(launch.env.OWNER_SECRET_TOKEN).toBeUndefined()
    expect(chat.resolveSessionEnv).not.toHaveBeenCalled()
    // The bot has one tool grant, which must keep naming its home, not this conversation's folder.
    expect(chat.resolveToolServers).toHaveBeenCalledWith(
      expect.anything(),
      chat.botHome,
      false,
      TEST_SPAWN_TOKEN
    )
  })

  it('launches Codex with its shell and its own CODEX_HOME', async () => {
    const home = join(root, 'codex-home')
    mkdirSync(home)
    const chat = launchOf('codex', agentSessionAccountHome(CODEX_STRUCTURED_AGENT, home))
    const launch = await createCodexStructuredLaunchResolver({
      ...chat.sources,
      resolveEnvironment: async () => ({ PATH: '/usr/bin', HOME: root, CODEX_HOME: home }),
      resolveLaunchArgs: () => [],
      resolveCommand: () => ({ command: '/usr/local/bin/codex', prefixArgs: [] })
    })(chat.request)

    expect(launch.cwd).toBe(chat.policy.cwd)
    expect(launch.readOnly ?? null).toBeNull()
    expect(launch.threadConfig?.['features.shell_tool']).not.toBe(false)
    expect(launch.threadConfig?.web_search).not.toBe('disabled')
    expect(launch.env.CODEX_HOME).toBe(home)
    expect(launch.env.OWNER_SECRET_TOKEN).toBeUndefined()
    expect(launch.confined).toBe(true)
  })

  it.each([
    ['antigravity', ANTIGRAVITY_LAUNCH_SPEC],
    ['gemini', GEMINI_LAUNCH_SPEC]
  ] as const)('launches %s without cutting its tools off', async (agent, spec: AcpLaunchSpec) => {
    const home = join(root, `${agent}-home`)
    mkdirSync(home)
    const accountHome =
      agent === 'antigravity'
        ? antigravityHostAccountHome(home)
        : await spec.account.resolve({
            launchEnv: { GEMINI_CLI_HOME: home },
            stateDirectory: root
          })
    const chat = launchOf(agent, accountHome)
    const launch = await createAcpStructuredLaunchResolver(spec, {
      ...chat.sources,
      savedSession: { hasProviderTurn: async () => false },
      resolveEnvironment: async () => ({ PATH: '/usr/bin', HOME: home, GEMINI_CLI_HOME: home }),
      resolveLaunchArgs: () => [],
      resolveCommand: () => `/usr/local/bin/${agent}`,
      probeVersion: async () => ({ version: '1.5.20' }),
      dataDirectory: join(root, 'data')
    })(chat.request)

    expect(launch.cwd).toBe(chat.policy.cwd)
    expect(launch.args).not.toContain('--sandbox')
    expect(launch.args).not.toContain('--dangerously-skip-permissions')
    expect(launch.confinedPolicy).toBeFalsy()
    expect(launch.fullAccess).toBe(false)
    // Never in one process with the owner's chats.
    expect(launch.spec.sharedServer).toBeUndefined()
    expect(launch.spec.sharedToolProcess).toBeUndefined()
    expect(chat.resolveSessionEnv).not.toHaveBeenCalled()
  })
})
