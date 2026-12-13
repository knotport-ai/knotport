import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY } from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES } from '../../../../../../shared/remote-runtime/protocol/electron-remote-runtime-client-capabilities'
import { MOBILE_RUNTIME_CAPABILITIES } from '../../../../../../shared/remote-runtime/protocol/mobile-runtime-capabilities'
import { WEB_RUNTIME_CLIENT_CAPABILITIES } from '../../../../../../shared/remote-runtime/protocol/web-runtime-client-capabilities'
import type { AgentSessionExecutionLocation } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../../../../../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import {
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { RpcContext } from '../../../core'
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
  return {
    bots: {
      list: () => [
        {
          id: 'bot-1',
          chatSessionId: BOT_HOME_SESSION,
          homeWorkspaceId: BOT_HOME_WORKSPACE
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
  it('allows owner desktop IPC and owner paired desktop/Tauri callers while rejecting non-owner, mobile, plugin, and agent callers', () => {
    expect(WEB_RUNTIME_CLIENT_CAPABILITIES).toContain(AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY)
    expect(ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES).toContain(
      AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY
    )
    expect(MOBILE_RUNTIME_CAPABILITIES).not.toContain(AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY)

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

    // Teammate share caller must be rejected even if capabilities claim support
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-teammate' },
          clientKind: 'runtime',
          callerScope: { kind: 'bot-share', botId: 'bot-1', accountId: 'acct-2' },
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
        })
      )
    ).toBe(false)

    // Mobile caller must be rejected
    expect(
      idleSwitchCallerAllowed(
        asRpcContext({
          caller: { kind: 'paired-device', deviceId: 'dev-phone' },
          clientKind: 'mobile',
          callerScope: { kind: 'mobile' },
          clientCapabilities: WEB_RUNTIME_CLIENT_CAPABILITIES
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
          caller: { kind: 'local-cli' },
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
