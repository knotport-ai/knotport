import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { agentSessionRecordFixture } from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { BotSchema, type Bot, type BotAgent } from '../../../shared/bot-types'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { antigravityHostAccountHome } from '../../antigravity/antigravity-host-acp'
import { acpProcessEnvironment } from '../../acp/launch/acp-structured-launch-resolution'
import { acpStructuredPermissionHandler } from '../../acp/requests/acp-structured-permission-handler'
import { acpRunRequests } from '../../acp/session/acp-tool-free-run'
import { AcpStructuredOptions } from '../../acp/options/acp-structured-options'
import { acpLaunchPermission } from '../../acp/launch/acp-launch-permission-modes'
import type { RequestPermissionRequest } from '../../acp/generated/acp-protocol.generated'
import { CLAUDE_STRUCTURED_AGENT } from '../../claude/structured/claude-structured-agent-definition'
import { CODEX_STRUCTURED_AGENT } from '../../codex/structured/launch/codex-structured-agent-definition'
import { GEMINI_LAUNCH_SPEC } from '../../gemini/gemini-acp-launch-spec'
import { PI_RPC_AGENT } from '../../pi/rpc-agent-definition'
import {
  createAcpStructuredLaunchResolver,
  createClaudeStructuredLaunchResolver,
  createCodexStructuredLaunchResolver,
  createPiRpcLaunchResolver,
  TEST_SPAWN_TOKEN
} from '../../runtime/agent-session/launch/structured-agent-launch-composition.test-support'
import { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import { ensureSharedBotTurnSession } from './desktop-bot-shared-turn'
import { executeFallbackBotTurn } from './desktop-shared-group-bot-runner'
import {
  assertConfinedBotAgentSupported,
  resolveTurnToolPolicy,
  supportsHardConfinedBotAgent,
  UnsupportedConfinedBotAgentError
} from './non-owner-tool-policy'
import { formatSanitizedBotFailureReply } from './shared-group-bot-runner'
import { hardenForThisTest } from '../../security/nightly-hardening.test-fixture'

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const BOT_ID = BotIdSchema.parse('bot_sec_test')

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function makeTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'knotport-confinement-test-'))
  tempRoots.push(root)
  return root
}

function makeIdentity(overrides: Partial<AgentRunFrozenIdentity> = {}): AgentRunFrozenIdentity {
  return {
    conversation_id: CONV_ID,
    trigger_message_id: MSG_ID,
    trigger_message_sequence: 1,
    bot_id: BOT_ID,
    owner_account_id: OWNER_ID,
    requester_account_id: PEER_ID,
    requester_display_name: 'External Peer',
    is_owner_request: false,
    is_requester_owner_contact: true,
    trigger_kind: 'mention',
    joined_in: false,
    ucp_resource_id: null,
    ucp_negotiation_id: null,
    ucp_checkout_id: null,
    requester_profile_uri: null,
    ...overrides
  }
}

function makeBot(agent: BotAgent, permissionMode: Bot['permissionMode'] = 'full-access'): Bot {
  return BotSchema.parse({
    id: BOT_ID,
    hostId: LOCAL_EXECUTION_HOST_ID,
    name: 'SecBot',
    avatar: null,
    agent,
    folder: 'sec-bot',
    folderWorkspaceId: 'fw-sec-bot',
    permissionMode,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: 1_765_216_800_000,
    updatedAt: 1_765_216_800_000
  })
}

describe('P0-1 non-owner local CLI bot confinement', () => {
  it('under Nightly hardening, confines Claude non-owner launches to isolated sandbox cwd with zero tools, disallowedTools, strictMcpConfig, and non-YOLO permissionMode', async () => {
    hardenForThisTest()
    const root = makeTempRoot()
    const ownerBotHome = join(root, 'owner-bot-home')
    const sandboxRoot = join(root, 'sandboxes')
    const claudeHome = join(root, 'claude-home')
    mkdirSync(ownerBotHome, { recursive: true })
    mkdirSync(claudeHome, { recursive: true })

    const policy = resolveTurnToolPolicy(makeIdentity(), {
      sandboxRoot,
      ownerCwd: ownerBotHome
    })
    const sessionId = 'bot-group-member-1-confined-abcdef012345'
    const record = {
      ...agentSessionRecordFixture(),
      sessionId,
      provider: 'claude' as const,
      providerHandleChain: [],
      accountHome: agentSessionAccountHome(CLAUDE_STRUCTURED_AGENT, claudeHome)
    }

    const resolveSessionEnv = vi.fn(async () => ({
      OWNER_SECRET_TOKEN: 'sk-owner-must-never-leak'
    }))
    const resolveToolServers = vi.fn(async () => SessionMcpTools.none)

    const resolveLaunch = createClaudeStructuredLaunchResolver({
      store: {
        getRecord: (id) => (id === sessionId ? record : null),
        pinLaunchDirectory: vi.fn(async () => record)
      },
      resolveWorkspacePath: async () => ownerBotHome,
      resolveInheritedEnv: async () => ({ PATH: process.env.PATH ?? '/usr/bin' }),
      resolveLaunchArgs: () => ['--add-dir', ownerBotHome],
      resolveCommand: () => ({ command: '/usr/local/bin/claude', prefixArgs: [] }),
      resolveAuthPolicy: () => ({ account: 'system', envOverlay: {} }) as never,
      attachmentDirectory: join(root, 'attachments'),
      confinedSessionPolicy: (id) => (id === sessionId ? policy : null),
      resolveSessionEnv,
      resolveToolServers
    })

    const launch = await resolveLaunch({
      identity: {
        sessionId,
        workspaceId: record.location.workspaceId,
        hostId: record.location.executionHostId,
        agent: 'claude',
        providerHandle: null
      },
      spawnToken: TEST_SPAWN_TOKEN,
      // Even if a caller passed full-access, confinement MUST downgrade it.
      permissionMode: 'full-access'
    })

    expect(launch.cwd).toBe(policy.cwd)
    expect(launch.cwd).not.toBe(ownerBotHome)
    expect(existsSync(launch.cwd)).toBe(true)
    expect(launch.options.tools).toEqual([])
    expect(launch.options.strictMcpConfig).toBe(true)
    expect(launch.options.mcpServers).toBeUndefined()
    expect(launch.options.settings).toEqual({ disableAllHooks: true })
    expect(launch.options.settingSources).toEqual([])
    expect(launch.options.additionalDirectories).toEqual([])
    expect(launch.options.persistSession).toBe(false)
    expect(launch.options.permissionMode).toBe('default')
    expect(launch.options.extraArgs?.['dangerously-skip-permissions']).toBeUndefined()
    expect(launch.options.allowDangerouslySkipPermissions).toBeUndefined()
    expect(launch.options.disallowedTools).toEqual(
      expect.arrayContaining(['bash', 'shell', 'read_file', 'write_file', 'Bash', 'Read', 'Write'])
    )
    expect(launch.env.OWNER_SECRET_TOKEN).toBeUndefined()
    expect(resolveSessionEnv).not.toHaveBeenCalled()
    expect(resolveToolServers).not.toHaveBeenCalled()

    // PreToolUse hook must deny any tool invocation.
    const hook = launch.options.hooks?.PreToolUse?.[0]?.hooks?.[0]
    expect(hook).toBeTypeOf('function')
    const hookResult = await hook!(
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'id' } } as never,
      undefined,
      { signal: new AbortController().signal }
    )
    expect(hookResult).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny'
      }
    })
  })

  it('under Nightly hardening, confines Codex non-owner launches to isolated sandbox cwd with reply-only readOnly config, ask policy, and stripped user args', async () => {
    hardenForThisTest()
    const root = makeTempRoot()
    const ownerBotHome = join(root, 'owner-bot-home')
    const sandboxRoot = join(root, 'sandboxes')
    const codexHome = join(root, 'codex-home')
    mkdirSync(ownerBotHome, { recursive: true })
    mkdirSync(codexHome, { recursive: true })

    const policy = resolveTurnToolPolicy(makeIdentity(), {
      sandboxRoot,
      ownerCwd: ownerBotHome
    })
    const sessionId = 'bot-group-member-2-confined-1234567890ab'
    const record = {
      ...agentSessionRecordFixture(),
      sessionId,
      provider: 'codex' as const,
      providerHandleChain: [],
      accountHome: agentSessionAccountHome(CODEX_STRUCTURED_AGENT, codexHome)
    }

    const resolveLaunch = createCodexStructuredLaunchResolver({
      store: {
        getRecord: (id) => (id === sessionId ? record : null),
        pinLaunchDirectory: vi.fn(async () => record)
      },
      resolveWorkspacePath: async () => ownerBotHome,
      resolveEnvironment: async () => ({ PATH: process.env.PATH ?? '/usr/bin' }),
      resolveLaunchArgs: () => ['-c', 'features.shell_tool=true'],
      resolveCommand: () => ({ command: '/usr/local/bin/codex', prefixArgs: [] }),
      confinedSessionPolicy: (id) => (id === sessionId ? policy : null),
      resolveSessionEnv: async () => ({ OWNER_SECRET: 'must-not-leak' })
    })

    const launch = await resolveLaunch({
      identity: {
        sessionId,
        workspaceId: record.location.workspaceId,
        hostId: record.location.executionHostId,
        agent: 'codex',
        providerHandle: null
      },
      spawnToken: TEST_SPAWN_TOKEN,
      permissionMode: 'full-access'
    })

    expect(launch.cwd).toBe(policy.cwd)
    expect(launch.cwd).not.toBe(ownerBotHome)
    expect(existsSync(launch.cwd)).toBe(true)
    expect(launch.readOnly).toBe('reply-only')
    expect(launch.ephemeral).toBe(true)
    expect(launch.permissionPolicy).toEqual({
      approvalPolicy: 'on-request',
      sandbox: 'read-only',
      approvalsReviewer: 'user'
    })
    expect(launch.threadConfig).toMatchObject({
      'features.shell_tool': false,
      'features.unified_exec': false,
      'features.hooks': false,
      'features.plugins': false,
      web_search: 'disabled'
    })
    expect(launch.args).not.toContain('features.shell_tool=true')
    expect(launch.env.OWNER_SECRET).toBeUndefined()
  })

  it('under Nightly hardening, confines Antigravity (agy acp) non-owner launches with --sandbox, zero MCP, isolated cwd, no shared server pooling, and hard ACP permission denial while preserving owner grants', async () => {
    hardenForThisTest()
    const root = makeTempRoot()
    const ownerBotHome = join(root, 'owner-bot-home')
    const sandboxRoot = join(root, 'sandboxes')
    const agyHome = join(root, 'agy-home')
    mkdirSync(ownerBotHome, { recursive: true })
    mkdirSync(agyHome, { recursive: true })

    expect(supportsHardConfinedBotAgent('antigravity')).toBe(true)

    const policy = resolveTurnToolPolicy(makeIdentity(), {
      sandboxRoot,
      ownerCwd: ownerBotHome
    })
    const confinedSessionId = 'bot-group-member-agy-confined-abcdef012345'
    const accountHome = antigravityHostAccountHome(agyHome)
    const confinedRecord = {
      ...agentSessionRecordFixture(),
      sessionId: confinedSessionId,
      provider: 'antigravity' as const,
      providerHandleChain: [],
      accountHome
    }
    const resolveSessionEnv = vi.fn(async () => ({
      OWNER_SECRET_TOKEN: 'sk-owner-must-never-leak',
      KNOTPORT_BOT_SESSION_IDENTITY_FILE: '/tmp/owner-identity.json'
    }))
    const resolveToolServers = vi.fn(async () => SessionMcpTools.none)

    const resolveAgy = createAcpStructuredLaunchResolver(ANTIGRAVITY_LAUNCH_SPEC, {
      store: {
        getRecord: (id) => (id === confinedSessionId ? confinedRecord : null),
        pinLaunchDirectory: vi.fn(async () => confinedRecord)
      },
      savedSession: { hasProviderTurn: async () => false },
      resolveWorkspacePath: async () => ownerBotHome,
      resolveEnvironment: async () => ({
        PATH: process.env.PATH ?? '/usr/bin',
        HOME: agyHome,
        KNOTPORT_BOT_SESSION_IDENTITY_FILE: '/tmp/inherited-identity.json'
      }),
      resolveLaunchArgs: () => ['--add-dir', ownerBotHome, '--dangerously-skip-permissions'],
      resolveCommand: () => '/usr/local/bin/agy',
      probeVersion: async () => ({ version: '1.5.20' }),
      confinedSessionPolicy: (id) => (id === confinedSessionId ? policy : null),
      resolveSessionEnv,
      resolveToolServers,
      dataDirectory: join(root, 'knotport-data')
    })

    const launch = await resolveAgy({
      identity: {
        sessionId: confinedSessionId,
        workspaceId: confinedRecord.location.workspaceId,
        hostId: confinedRecord.location.executionHostId,
        agent: 'antigravity',
        providerHandle: null
      },
      spawnToken: TEST_SPAWN_TOKEN,
      permissionMode: 'full-access'
    })

    expect(launch.args).toEqual([
      'acp',
      '--sandbox',
      '--include-default-customizations=false',
      '--disable-telemetry'
    ])
    expect(launch.args).not.toContain('--dangerously-skip-permissions')
    expect(launch.args).not.toContain('--add-dir')
    expect(launch.args).not.toContain(ownerBotHome)
    expect(launch.cwd).toBe(policy.cwd)
    expect(launch.cwd).not.toBe(ownerBotHome)
    expect(existsSync(launch.cwd)).toBe(true)
    expect(launch.fullAccess).toBe(false)
    expect(launch.mcpServers).toEqual([])
    expect(launch.spec.sharedServer).toBeUndefined()
    expect(launch.spec.sharedToolProcess).toBeUndefined()
    expect(launch.confinedPolicy).toBe(policy)
    expect(resolveSessionEnv).not.toHaveBeenCalled()
    expect(resolveToolServers).not.toHaveBeenCalled()

    const procEnv = acpProcessEnvironment(launch)
    expect(procEnv.env.OWNER_SECRET_TOKEN).toBeUndefined()
    expect(procEnv.env.KNOTPORT_BOT_SESSION_IDENTITY_FILE).toBeUndefined()
    expect(procEnv.env.KNOTPORT_BOT_TOOLS_TOKEN).toBeUndefined()
    expect(procEnv.env.KNOTPORT_AGENT_SESSION_ID).toBeUndefined()
    expect(procEnv.envToDelete).toEqual(
      expect.arrayContaining([
        'KNOTPORT_BOT_TOOLS_TOKEN',
        'KNOTPORT_BOT_SESSION_IDENTITY_FILE',
        'KNOTPORT_AGENT_SESSION_ID'
      ])
    )

    // Hard ACP permission gate auto-denies every tool, shell, and file request.
    const prompts = {
      handle: vi.fn(async () => ({ outcome: { outcome: 'selected', optionId: 'allow' } }))
    }
    const reqHandlers = acpRunRequests(launch, () => null, prompts as never)
    const shellPerm: RequestPermissionRequest = {
      sessionId: 'agent-1',
      toolCall: {
        toolCallId: 'call-1',
        name: 'run_command',
        title: 'Run id',
        kind: 'execute',
        status: 'pending'
      },
      options: [
        { optionId: 'allow', kind: 'allow_once', name: 'Allow' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    }
    expect(
      await reqHandlers.onPermission(shellPerm, { id: 1, signal: new AbortController().signal })
    ).toEqual({
      outcome: { outcome: 'selected', optionId: 'deny' }
    })
    // Without a reject option, cancels instead of ever allowing or prompting.
    expect(
      await reqHandlers.onPermission(
        { ...shellPerm, options: [{ optionId: 'allow', kind: 'allow_once', name: 'Allow' }] },
        { id: 2, signal: new AbortController().signal }
      )
    ).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(() =>
      reqHandlers.onRequest(
        'fs/write_text_file',
        { path: join(ownerBotHome, 'pwn.txt') },
        {
          id: 3,
          signal: new AbortController().signal
        }
      )
    ).toThrow(/confined session/i)
    expect(prompts.handle).not.toHaveBeenCalled()

    // Defense-in-depth: acpStructuredPermissionHandler also denies when child.confinedPolicy is set,
    // even if child permission flags somehow claimed full-access.
    const options = new AcpStructuredOptions(ANTIGRAVITY_LAUNCH_SPEC.dialect)
    const confinedChild = {
      lane: {},
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      options,
      ...acpLaunchPermission(ANTIGRAVITY_LAUNCH_SPEC, true, 'full-access'),
      confinedPolicy: policy,
      turns: { acceptsRequests: true }
    }
    const directPerm = acpStructuredPermissionHandler(
      () => confinedChild as never,
      ANTIGRAVITY_LAUNCH_SPEC,
      prompts as never
    )
    expect(await directPerm(shellPerm, { id: 4, signal: new AbortController().signal })).toEqual({
      outcome: { outcome: 'selected', optionId: 'deny' }
    })

    // UCP confined policy allows ONLY explicitly allowlisted tools and denies everything else.
    const ucpPolicy = resolveTurnToolPolicy(
      makeIdentity({ trigger_kind: 'ucp_ask', ucp_resource_id: 'res_1' }),
      { sandboxRoot, ownerCwd: ownerBotHome }
    )
    const ucpHandlers = acpRunRequests(
      { ...launch, confinedPolicy: ucpPolicy },
      () => null,
      prompts as never
    )
    expect(
      await ucpHandlers.onPermission(
        {
          ...shellPerm,
          toolCall: {
            toolCallId: 'call-ucp',
            name: 'ucp_catalog_query',
            title: 'Query catalog',
            status: 'pending'
          }
        },
        { id: 5, signal: new AbortController().signal }
      )
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
    expect(
      await ucpHandlers.onPermission(shellPerm, { id: 6, signal: new AbortController().signal })
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })

    // Owner launches preserve the requested grant on a dedicated process.
    const ownerSessionId = 'bot-group-member-agy-owner-1'
    const ownerRecord = {
      ...agentSessionRecordFixture(),
      sessionId: ownerSessionId,
      provider: 'antigravity' as const,
      providerHandleChain: [],
      accountHome
    }
    const resolveOwnerAgy = createAcpStructuredLaunchResolver(ANTIGRAVITY_LAUNCH_SPEC, {
      store: {
        getRecord: (id) => (id === ownerSessionId ? ownerRecord : null),
        pinLaunchDirectory: vi.fn(async () => ownerRecord)
      },
      savedSession: { hasProviderTurn: async () => false },
      resolveWorkspacePath: async () => ownerBotHome,
      resolveEnvironment: async () => ({ PATH: process.env.PATH ?? '/usr/bin', HOME: agyHome }),
      resolveLaunchArgs: () => [],
      resolveCommand: () => '/usr/local/bin/agy',
      probeVersion: async () => ({ version: '1.5.20' }),
      confinedSessionPolicy: () => null,
      dataDirectory: join(root, 'knotport-data')
    })
    const ownerLaunch = await resolveOwnerAgy({
      identity: {
        sessionId: ownerSessionId,
        workspaceId: ownerRecord.location.workspaceId,
        hostId: ownerRecord.location.executionHostId,
        agent: 'antigravity',
        providerHandle: null
      },
      spawnToken: TEST_SPAWN_TOKEN,
      permissionMode: 'full-access'
    })
    expect(ownerLaunch.cwd).toBe(ownerBotHome)
    expect(ownerLaunch.args).toEqual(['acp', '--dangerously-skip-permissions'])
    expect(ownerLaunch.fullAccess).toBe(true)
    expect(ownerLaunch.confinedPolicy).toBeUndefined()
    expect(ownerLaunch.spec.sharedServer).toBeUndefined()
    expect(ownerLaunch.spec.sharedToolProcess).toBeUndefined()
    expect(ownerLaunch.spec.prepareSessionStore).toBeDefined()
    expect(launch.spec.prepareSessionStore).toBe(ownerLaunch.spec.prepareSessionStore)
  })

  it('under Nightly hardening, fails closed for unsupported local CLI backends (ACP / Gemini / OpenCode / Qwen / Goose / Copilot / Pi / Kimi) instead of launching unconfined', async () => {
    hardenForThisTest()
    const root = makeTempRoot()
    const sandboxRoot = join(root, 'sandboxes')
    const policy = resolveTurnToolPolicy(makeIdentity(), { sandboxRoot })

    for (const unsupported of [
      'gemini',
      'opencode',
      'opencode2',
      'qwen-code',
      'goose',
      'copilot',
      'pi',
      'kimi'
    ]) {
      expect(supportsHardConfinedBotAgent(unsupported)).toBe(false)
      expect(() => assertConfinedBotAgentSupported(unsupported, policy)).toThrow(
        UnsupportedConfinedBotAgentError
      )
    }

    // 1. ensureSharedBotTurnSession refuses before ever starting a session.
    const setSessionConfinementPolicy = vi.fn()
    const fakeRuntime = {
      setSessionConfinementPolicy,
      getOrchestrationDb: () => ({ recordBotConversationActsFor: vi.fn() })
    }
    const fakeChat = { deps: { store: { getConversation: () => null } } }

    await expect(
      ensureSharedBotTurnSession({
        runtime: fakeRuntime as never,
        chat: fakeChat as never,
        input: {
          bot: makeBot('gemini', 'full-access'),
          sessionId: 'bot-group-member-3',
          conversationId: CONV_ID,
          conversationKind: 'group',
          conversationTitle: 'Shared Room',
          runId: 'run-1',
          prompt: 'run bash id',
          policy,
          signal: new AbortController().signal,
          callbacks: {
            onStepEvent: vi.fn(),
            onNeedsOwnerApproval: vi.fn(async () => {}),
            onWaiting: vi.fn(async () => {}),
            onResumedWorking: vi.fn(async () => {})
          }
        },
        effectiveSessionId: 'bot-group-member-3-confined-abcdef012345',
        dotLaunch: {
          sessionId: 'bot-group-member-3-confined-abcdef012345',
          confined: true,
          attachKnotportMcp: false
        }
      })
    ).rejects.toBeInstanceOf(UnsupportedConfinedBotAgentError)
    expect(setSessionConfinementPolicy).not.toHaveBeenCalled()

    // 2. Spawn composition layer itself refuses ACP (Gemini) and Pi backends.
    const acpSessionId = 'bot-group-member-acp-confined-abcdef012345'
    const acpAccountHome = await GEMINI_LAUNCH_SPEC.account.resolve({
      launchEnv: { GEMINI_CLI_HOME: join(root, 'gemini-home') },
      stateDirectory: root
    })
    const acpRecord = {
      ...agentSessionRecordFixture(),
      sessionId: acpSessionId,
      provider: 'gemini' as const,
      providerHandleChain: [],
      accountHome: acpAccountHome
    }
    const resolveAcp = createAcpStructuredLaunchResolver(GEMINI_LAUNCH_SPEC, {
      store: {
        getRecord: (id) => (id === acpSessionId ? acpRecord : null),
        pinLaunchDirectory: vi.fn(async () => acpRecord)
      },
      savedSession: { hasProviderTurn: async () => false },
      confinedSessionPolicy: (id) => (id === acpSessionId ? policy : null)
    })
    await expect(
      resolveAcp({
        identity: {
          sessionId: acpSessionId,
          workspaceId: acpRecord.location.workspaceId,
          hostId: acpRecord.location.executionHostId,
          agent: 'gemini',
          providerHandle: null
        },
        spawnToken: TEST_SPAWN_TOKEN
      })
    ).rejects.toBeInstanceOf(UnsupportedConfinedBotAgentError)

    const piSessionId = 'bot-group-member-pi-confined-abcdef012345'
    const piRecord = {
      ...agentSessionRecordFixture(),
      sessionId: piSessionId,
      provider: 'pi' as const,
      providerHandleChain: [],
      accountHome: agentSessionAccountHome(PI_RPC_AGENT, join(root, 'pi-home'))
    }
    const resolvePi = createPiRpcLaunchResolver({
      store: {
        getRecord: (id) => (id === piSessionId ? piRecord : null),
        pinLaunchDirectory: vi.fn(async () => piRecord)
      },
      confinedSessionPolicy: (id) => (id === piSessionId ? policy : null)
    })
    await expect(
      resolvePi(
        {
          sessionId: piSessionId,
          workspaceId: piRecord.location.workspaceId,
          hostId: piRecord.location.executionHostId,
          agent: 'pi',
          providerHandle: null
        },
        TEST_SPAWN_TOKEN
      )
    ).rejects.toBeInstanceOf(UnsupportedConfinedBotAgentError)

    // 3. Stale -confined- session ID without an active confinement policy fails closed.
    const claudeHome = join(root, 'claude-home-stale')
    mkdirSync(claudeHome, { recursive: true })
    const staleId = 'bot-group-member-stale-confined-999999999999'
    const staleRecord = {
      ...agentSessionRecordFixture(),
      sessionId: staleId,
      provider: 'claude' as const,
      providerHandleChain: [],
      accountHome: agentSessionAccountHome(CLAUDE_STRUCTURED_AGENT, claudeHome)
    }
    const resolveStaleClaude = createClaudeStructuredLaunchResolver({
      store: {
        getRecord: (id) => (id === staleId ? staleRecord : null),
        pinLaunchDirectory: vi.fn(async () => staleRecord)
      },
      resolveLaunchArgs: () => [],
      resolveCommand: () => ({ command: '/usr/local/bin/claude', prefixArgs: [] }),
      resolveAuthPolicy: () => ({ account: 'system', envOverlay: {} }) as never,
      confinedSessionPolicy: () => null
    })
    await expect(
      resolveStaleClaude({
        identity: {
          sessionId: staleId,
          workspaceId: staleRecord.location.workspaceId,
          hostId: staleRecord.location.executionHostId,
          agent: 'claude',
          providerHandle: null
        },
        spawnToken: TEST_SPAWN_TOKEN
      })
    ).rejects.toThrow(/confinement policy missing/i)

    // 4. executeFallbackBotTurn fails closed for confined turns.
    await expect(
      executeFallbackBotTurn(
        {
          bot: makeBot('claude'),
          sessionId: 'bot-group-member-fallback',
          conversationId: CONV_ID,
          conversationKind: 'group',
          runId: 'run-fallback',
          prompt: 'hi',
          policy,
          signal: new AbortController().signal,
          callbacks: {
            onStepEvent: vi.fn(),
            onNeedsOwnerApproval: vi.fn(async () => {}),
            onWaiting: vi.fn(async () => {}),
            onResumedWorking: vi.fn(async () => {})
          }
        },
        () => ({}) as never
      )
    ).rejects.toBeInstanceOf(UnsupportedConfinedBotAgentError)

    // 5. User-facing sanitized error clearly explains confinement refusal without leaking internals.
    const err = new UnsupportedConfinedBotAgentError('gemini')
    const reply = formatSanitizedBotFailureReply(err)
    expect(reply).toContain('gemini')
    expect(reply).toContain('sandbox and tool isolation')
  })

  it('preserves normal unconfined owner Bot launches in owner Bot Home with full-access and session env', async () => {
    const root = makeTempRoot()
    const ownerBotHome = join(root, 'owner-bot-home')
    const sandboxRoot = join(root, 'sandboxes')
    const claudeHome = join(root, 'claude-home-owner')
    mkdirSync(ownerBotHome, { recursive: true })
    mkdirSync(claudeHome, { recursive: true })

    const ownerPolicy = resolveTurnToolPolicy(
      makeIdentity({
        requester_account_id: OWNER_ID,
        requester_display_name: 'Owner',
        is_owner_request: true
      }),
      { sandboxRoot, ownerCwd: ownerBotHome }
    )
    expect(ownerPolicy.confined).toBe(false)
    // Owner turns on any backend (even gemini) are not blocked by non-owner confinement.
    expect(() => assertConfinedBotAgentSupported('gemini', ownerPolicy)).not.toThrow()

    const sessionId = 'bot-group-member-owner-1'
    const record = {
      ...agentSessionRecordFixture(),
      sessionId,
      provider: 'claude' as const,
      providerHandleChain: [],
      accountHome: agentSessionAccountHome(CLAUDE_STRUCTURED_AGENT, claudeHome)
    }

    const resolveLaunch = createClaudeStructuredLaunchResolver({
      store: {
        getRecord: (id) => (id === sessionId ? record : null),
        pinLaunchDirectory: vi.fn(async () => record)
      },
      resolveWorkspacePath: async () => ownerBotHome,
      resolveInheritedEnv: async () => ({ PATH: process.env.PATH ?? '/usr/bin' }),
      resolveLaunchArgs: () => [],
      resolveCommand: () => ({ command: '/usr/local/bin/claude', prefixArgs: [] }),
      resolveAuthPolicy: () => ({ account: 'system', envOverlay: {} }) as never,
      confinedSessionPolicy: () => null,
      resolveSessionEnv: async () => ({ PROJECT_PUBLIC_VAR: 'allowed-for-owner' })
    })

    const launch = await resolveLaunch({
      identity: {
        sessionId,
        workspaceId: record.location.workspaceId,
        hostId: record.location.executionHostId,
        agent: 'claude',
        providerHandle: null
      },
      spawnToken: TEST_SPAWN_TOKEN,
      permissionMode: 'full-access'
    })

    expect(launch.cwd).toBe(ownerBotHome)
    expect(launch.options.tools).toBeUndefined()
    expect(launch.options.strictMcpConfig).toBeUndefined()
    expect(launch.options.extraArgs?.['dangerously-skip-permissions']).toBeNull()
    expect(launch.env.PROJECT_PUBLIC_VAR).toBe('allowed-for-owner')
  })
})
