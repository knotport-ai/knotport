import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY,
  AGENT_SESSION_PHONE_SWITCH_PROVIDER_RUNTIME_CAPABILITY,
  AGENT_SESSION_RUNTIME_CAPABILITIES,
  CLAUDE_STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
  STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY
} from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES } from '../../../../../../shared/remote-runtime/protocol/electron-remote-runtime-client-capabilities'
import { MOBILE_RUNTIME_CAPABILITIES } from '../../../../../../shared/remote-runtime/protocol/mobile-runtime-capabilities'
import { WEB_RUNTIME_CLIENT_CAPABILITIES } from '../../../../../../shared/remote-runtime/protocol/web-runtime-client-capabilities'
import type { AgentSessionExecutionLocation } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { SHARE_BY_ENVELOPE_SESSION } from '../../../../../../shared/bots/bot-share-rpc-methods'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../../../../../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { denyRpcMethodForCaller } from '../../../callers/rpc-caller-scope'
import type { RpcContext } from '../../../core'
import { MOBILE_RPC_METHOD_ROUTES } from '../../../server/runtime-rpc-mobile-method-routing'
import {
  clearStructuredHostStub,
  dispatcher,
  hostStub
} from '../protocol/structured-agent-session-rpc.test-fixture'
import { envelope, request } from '../protocol/structured-agent-session-rpc-client.test-fixture'
import { STRUCTURED_AGENT_SESSION_OPTIONS_READ_METHODS } from '../catalog/structured-agent-session-options-read'
import { STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS } from './structured-agent-session-prompt-response'
import {
  idleSwitchCallerAllowed,
  idleSwitchPersonalChat,
  isOwnerBotHome
} from './structured-agent-session-idle-switch-admission'

const KNOTPORT_CHAT_SESSION = '11111111-1111-4111-8111-111111111111'
const BOT_HOME_SESSION = '22222222-2222-4222-8222-222222222222'
const BOT_TOPIC_SESSION = '33333333-3333-4333-8333-333333333333'
const BOT_HOME_WORKSPACE = 'folder:/bots/assistant'
const GROUP_SESSION = 'bot-group-member-44444444-4444-4444-8444-444444444444'

function createRuntime(options?: {
  linkedSessions?: readonly string[]
  tabPerson?: string
  tabPeople?: readonly string[]
  workerSessions?: readonly string[]
}) {
  const linked = new Set(options?.linkedSessions ?? [])
  const workerIncarnations = new Set(
    (options?.workerSessions ?? []).map((id) => structuredWorkerProcessIncarnation(id))
  )
  const meta = Object.fromEntries(
    [...linked].map((sessionId) => [
      `repo::${sessionId}`,
      {
        externalConversations: [
          {
            source: 'slack',
            externalId: `C1:${sessionId}`,
            paneKey: `structured-session:${sessionId}`,
            sessionId,
            agent: 'claude',
            createdAt: 1
          }
        ]
      }
    ])
  )
  const store = {
    getRepos: () => [],
    getAllWorktreeMetaForHost: () => meta,
    getAllWorktreeMeta: () => meta,
    getRepositories: () => ({}),
    getAllFolders: () => ({}),
    getFolderWorkspaces: () => [],
    getAllWorkspaceMeta: () => ({}),
    setWorkspaceMeta: () => undefined
  }
  const db = {
    getWorkerTerminalResourceByProcessIncarnation: (incarnation: string) =>
      workerIncarnations.has(incarnation)
        ? {
            terminal_handle: 'worker_1',
            pane_key: 'structured-session:55555555-5555-4555-8555-555555555555',
            process_incarnation: incarnation,
            worktree_id: 'repo::/wt',
            host_scope: null
          }
        : undefined,
    hasRecordedStructuredWorkerSession: (_session: string, incarnation: string) =>
      workerIncarnations.has(incarnation)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test runtime supplies only bots, chatTabPersonOf, chatTabPeople, requireStore, and getOrchestrationDb.
  return {
    bots: {
      list: () => [
        {
          id: 'bot-1',
          chatSessionId: BOT_HOME_SESSION,
          homeWorkspaceId: BOT_HOME_WORKSPACE,
          folderWorkspaceId: '/bots/assistant'
        }
      ]
    },
    chatTabPersonOf: () => options?.tabPerson ?? 'owner',
    chatTabPeople: () => [...(options?.tabPeople ?? [options?.tabPerson ?? 'owner'])],
    requireStore: () => store,
    getOrchestrationDb: () => db
  } as unknown as RpcContext['runtime']
}

function asRpcContext(partial: Partial<RpcContext>): RpcContext {
  return partial as RpcContext
}

describe('idleSwitchCallerAllowed', () => {
  it('allows owner desktop IPC, owner paired desktop/Tauri, and owner paired mobile phone while rejecting teammates, uncapable phones, CLI, plugin, and agent callers', () => {
    expect(WEB_RUNTIME_CLIENT_CAPABILITIES).toContain(AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY)
    expect(ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES).toContain(
      AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY
    )
    expect(MOBILE_RUNTIME_CAPABILITIES).not.toContain(AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY)
    expect(AGENT_SESSION_RUNTIME_CAPABILITIES).toContain(
      AGENT_SESSION_PHONE_SWITCH_PROVIDER_RUNTIME_CAPABILITY
    )

    // Electron local desktop IPC
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'desktop' },
          callerScope: { kind: 'owner' },
          clientCapabilities: DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(true)

    // Tauri / web paired runtime
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-tauri' },
          clientKind: 'runtime',
          callerScope: { kind: 'runtime-paired', grants: [], browser: true },
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(true)

    // Electron paired desktop without browser flag
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-electron' },
          clientKind: 'runtime',
          callerScope: { kind: 'runtime-paired', grants: [] },
          clientCapabilities: ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(true)

    // Owner's own paired mobile phone (direct or relayed through owner's paired desktop)
    for (const callerScope of [
      { kind: 'mobile' as const, delegated: false },
      { kind: 'mobile' as const, delegated: true }
    ]) {
      expect(
        idleSwitchCallerAllowed(
          asRpcContext({
            caller: { kind: 'paired-device', deviceId: 'dev-phone' },
            clientKind: 'mobile',
            callerScope,
            clientCapabilities: [AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY]
          })
        )
      ).toBe(true)
    }

    // Older mobile phone that has not advertised idle-switch support must be rejected
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-phone-old' },
          clientKind: 'mobile',
          callerScope: { kind: 'mobile', delegated: false },
          clientCapabilities: [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY]
        })
      )
    ).toBe(false)

    // Teammate share callers (desktop, mobile phone, or owner viewing teammate workspace) must be rejected
    for (const context of [
      asRpcContext({
        caller: { kind: 'paired-device', deviceId: 'dev-teammate' },
        clientKind: 'runtime',
        callerScope: { kind: 'bot-share', botId: 'bot-1', accountId: 'acct-2' },
        clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
      }),
      asRpcContext({
        caller: { kind: 'paired-device', deviceId: 'dev-teammate-phone' },
        clientKind: 'mobile',
        callerScope: { kind: 'bot-share', botId: 'bot-1', accountId: 'acct-2' },
        clientCapabilities: [AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY]
      }),
      asRpcContext({
        caller: { kind: 'paired-device', deviceId: 'dev-owner-view' },
        clientKind: 'mobile',
        callerScope: {
          kind: 'bot-share',
          botId: 'bot-1',
          accountId: 'acct-2',
          viewedBy: 'owner'
        },
        clientCapabilities: [AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY]
      })
    ]) {
      expect(idleSwitchCallerAllowed(context)).toBe(false)
    }

    // Mismatched clientKind / callerScope must be rejected
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-phone' },
          clientKind: 'mobile',
          callerScope: { kind: 'runtime-paired', grants: [] },
          clientCapabilities: [AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY]
        })
      )
    ).toBe(false)

    // Agent / CLI / forwarded orchestration / plugin callers must be rejected
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-cli', agent: true },
          clientKind: 'runtime',
          callerScope: { kind: 'runtime-paired', grants: [] },
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(false)
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-phone-cli', agent: true },
          clientKind: 'mobile',
          callerScope: { kind: 'mobile', delegated: false },
          clientCapabilities: [AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY]
        })
      )
    ).toBe(false)
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'local-cli' },
          callerScope: { kind: 'owner' },
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(false)
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: {
            kind: 'agent-session',
            principalKind: 'bot',
            botId: 'bot-1',
            sessionId: BOT_HOME_SESSION,
            actsFor: 'owner',
            tainted: false
          },
          callerScope: { kind: 'owner' },
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(false)
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-tauri' },
          clientKind: 'runtime',
          callerScope: { kind: 'runtime-paired', grants: [], browser: true },
          orchestrationCaller: { address: 'caller' } as RpcContext['orchestrationCaller'],
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(false)
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'desktop' },
          callerScope: { kind: 'owner' },
          plugin: { key: 'plug', name: 'Plugin' },
          clientCapabilities: DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(false)
  })
})

describe('agentSession.switchProvider mobile routing and caller enforcement', () => {
  afterEach(clearStructuredHostStub)

  const mobileCaps = [
    STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
    CLAUDE_STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
    AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY
  ]

  function setupSwitchFixture(
    sessionId: string,
    record: { provider: string; committedProviderSwitches?: readonly unknown[] } = {
      provider: 'codex'
    }
  ) {
    const switchProvider = vi.fn(async () => ({
      ok: true as const,
      replayed: false as const,
      value: { agent: 'claude', applied: 'immediate' as const, options: {} }
    }))
    const conversation = {
      sessionId,
      ...record,
      location: {
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslDistro: null,
        workspaceId: BOT_HOME_WORKSPACE,
        workspaceKind: 'folder' as const
      }
    }
    const host = Object.assign(hostStub(), {
      sessionAgent: vi.fn(() => record.provider),
      mutations: { switchProvider }
    })
    Reflect.set(host, 'deps', {
      ...host.deps,
      store: {
        getRecord: () => conversation,
        getConversation: () => conversation,
        listConversations: () => [conversation],
        getVisibleSessionTabIndex: () => ({ present: true, sessionIds: [sessionId] })
      }
    })
    setStructuredAgentSessionHost(host)
    const runtimeBase = createRuntime()
    const rpc = dispatcher(
      {
        bots: runtimeBase.bots,
        chatTabPersonOf: runtimeBase.chatTabPersonOf,
        chatTabPeople: runtimeBase.chatTabPeople,
        requireStore: runtimeBase.requireStore,
        getOrchestrationDb: runtimeBase.getOrchestrationDb,
        ensureStructuredAgentSessionHost: vi.fn(async () => undefined),
        resolveStructuredAgentAccountHome: vi.fn()
      },
      [
        ...STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS,
        ...STRUCTURED_AGENT_SESSION_OPTIONS_READ_METHODS
      ]
    )
    return { rpc, switchProvider }
  }

  it('routes agentSession.switchProvider to the execution host for the owner’s paired mobile phone', async () => {
    expect(MOBILE_RPC_METHOD_ROUTES.get('agentSession.switchProvider')).toBe('execution-host')
    expect(
      denyRpcMethodForCaller(
        { kind: 'mobile', delegated: false },
        'agentSession.switchProvider',
        'workspace',
        SHARE_BY_ENVELOPE_SESSION
      )
    ).toBeNull()

    const { rpc, switchProvider } = setupSwitchFixture(BOT_HOME_SESSION)
    const ownerPhone = {
      pairedDeviceId: 'phone-1',
      clientKind: 'mobile' as const,
      callerScope: { kind: 'mobile' as const, delegated: false },
      clientCapabilities: mobileCaps
    }

    const optionsReply = await rpc.dispatch(
      request('agentSession.options', { sessionId: BOT_HOME_SESSION }),
      ownerPhone
    )
    expect(optionsReply).toMatchObject({
      ok: true,
      result: { agent: 'codex', canSwitchIdlePersonalChat: true, canStageBusySwitch: true }
    })

    const switchReply = await rpc.dispatch(
      request('agentSession.switchProvider', {
        envelope: envelope({ sessionId: BOT_HOME_SESSION }),
        agent: 'claude',
        idleOnly: true,
        whenBusy: 'after-turn'
      }),
      ownerPhone
    )
    expect(switchReply).toMatchObject({ ok: true, result: { ok: true } })
    expect(switchProvider).toHaveBeenCalledTimes(1)
    expect(switchProvider).toHaveBeenCalledWith(
      expect.objectContaining({ clientKind: 'mobile', userClient: 'mobile' }),
      expect.objectContaining({ agent: 'claude', idleOnly: true, whenBusy: 'after-turn' })
    )
  })

  it('names the current agent of a switched side chat in agentSession.options', async () => {
    const { rpc } = setupSwitchFixture(BOT_TOPIC_SESSION, {
      provider: 'claude',
      committedProviderSwitches: [{ fromProvider: 'codex', toProvider: 'claude' }]
    })
    const readOptions = (clientCapabilities: string[]) =>
      rpc.dispatch(request('agentSession.options', { sessionId: BOT_TOPIC_SESSION }), {
        pairedDeviceId: 'phone-1',
        clientKind: 'mobile',
        callerScope: { kind: 'mobile', delegated: false },
        clientCapabilities
      })

    expect(await readOptions(mobileCaps)).toMatchObject({
      ok: true,
      result: { agent: 'claude', canSwitchIdlePersonalChat: true, hasSwitchedAgent: true }
    })

    // A phone that cannot switch still learns which agent the chat runs.
    const withoutSwitching = await readOptions([
      STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
      CLAUDE_STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY
    ])
    expect(withoutSwitching).toMatchObject({ ok: true, result: { agent: 'claude' } })
    expect(withoutSwitching).not.toHaveProperty('result.canSwitchIdlePersonalChat')
  })

  it('refuses teammates, local-cli, and uncapable mobile phones from switching providers', async () => {
    const { rpc, switchProvider } = setupSwitchFixture(BOT_TOPIC_SESSION)
    const params = {
      envelope: envelope({ sessionId: BOT_TOPIC_SESSION }),
      agent: 'claude',
      idleOnly: true as const
    }

    const teammatePhoneReply = await rpc.dispatch(request('agentSession.switchProvider', params), {
      pairedDeviceId: 'teammate-phone',
      clientKind: 'mobile',
      callerScope: { kind: 'bot-share', botId: 'bot-1', accountId: 'acct-2' },
      clientCapabilities: mobileCaps
    })
    expect(
      teammatePhoneReply.ok ? teammatePhoneReply.result : teammatePhoneReply.error
    ).toMatchObject(
      teammatePhoneReply.ok
        ? { ok: false, refusal: { code: 'structured_agent_session_unsupported' } }
        : { code: 'not_found' }
    )

    const uncapablePhoneReply = await rpc.dispatch(request('agentSession.switchProvider', params), {
      pairedDeviceId: 'phone-old',
      clientKind: 'mobile',
      callerScope: { kind: 'mobile', delegated: false },
      clientCapabilities: [
        STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
        CLAUDE_STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY
      ]
    })
    expect(uncapablePhoneReply).toMatchObject({
      ok: true,
      result: { ok: false, refusal: { code: 'structured_agent_session_unsupported' } }
    })

    const cliReply = await rpc.dispatch(request('agentSession.switchProvider', params), {
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'owner' },
      clientCapabilities: mobileCaps
    })
    expect(cliReply).toMatchObject({
      ok: true,
      result: { ok: false, refusal: { code: 'structured_agent_session_unsupported' } }
    })

    expect(switchProvider).not.toHaveBeenCalled()
  })
})

describe('idleSwitchPersonalChat', () => {
  afterEach(() => {
    structuredWorkerIdentities.forget('worker_1')
  })

  const localLocation: AgentSessionExecutionLocation = {
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    wslDistro: null,
    workspaceId: 'repo::/wt',
    workspaceKind: 'git-worktree'
  }
  const botWorkspaceLocation: AgentSessionExecutionLocation = {
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    wslDistro: null,
    workspaceId: BOT_HOME_WORKSPACE,
    workspaceKind: 'folder'
  }

  it('allows owner personal chats, Bot Home, and owner Bot topic chats while keeping connector-linked non-Home, shared, group, worker, and non-local chats excluded', () => {
    const runtime = createRuntime({
      linkedSessions: [BOT_HOME_SESSION, BOT_TOPIC_SESSION],
      workerSessions: ['55555555-5555-4555-8555-555555555555']
    })

    expect(
      idleSwitchPersonalChat(createRuntime(), {
        sessionId: KNOTPORT_CHAT_SESSION,
        location: localLocation
      })
    ).toBe(true)

    expect(isOwnerBotHome(runtime, BOT_HOME_SESSION)).toBe(true)
    expect(
      idleSwitchPersonalChat(runtime, {
        sessionId: BOT_HOME_SESSION,
        location: botWorkspaceLocation
      })
    ).toBe(true)

    // Unlinked Bot topic chat inside Bot Home workspace is allowed (and is not Bot Home for busy staging)
    expect(isOwnerBotHome(createRuntime(), BOT_TOPIC_SESSION)).toBe(false)
    expect(
      idleSwitchPersonalChat(createRuntime(), {
        sessionId: BOT_TOPIC_SESSION,
        location: botWorkspaceLocation
      })
    ).toBe(true)

    // Connector-linked non-Home Bot topic chat remains rejected
    expect(
      idleSwitchPersonalChat(runtime, {
        sessionId: BOT_TOPIC_SESSION,
        location: botWorkspaceLocation
      })
    ).toBe(false)

    // Bot group chat, worker chat, and non-owner / mixed tab chats remain rejected
    expect(
      idleSwitchPersonalChat(createRuntime(), {
        sessionId: GROUP_SESSION,
        location: botWorkspaceLocation
      })
    ).toBe(false)
    expect(
      idleSwitchPersonalChat(runtime, {
        sessionId: '55555555-5555-4555-8555-555555555555',
        location: localLocation
      })
    ).toBe(false)
    expect(
      idleSwitchPersonalChat(
        createRuntime({ tabPerson: 'teammate:acct-2', tabPeople: ['teammate:acct-2'] }),
        { sessionId: BOT_TOPIC_SESSION, location: botWorkspaceLocation }
      )
    ).toBe(false)
    expect(
      idleSwitchPersonalChat(
        createRuntime({ tabPerson: 'owner', tabPeople: ['owner', 'teammate:acct-2'] }),
        { sessionId: BOT_TOPIC_SESSION, location: botWorkspaceLocation }
      )
    ).toBe(false)
  })
})
