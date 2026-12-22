import { mkdtempSync, rmSync } from 'node:fs'
import { changeBotToolEntries } from '../bots/bot-tools-file'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  postConnectorAction,
  sendGmailDraft,
  searchGmail,
  linearIssueCreate,
  linearCommentEdit,
  linearCommentDelete,
  linearSearchForAgents,
  createRepoIssue,
  mergeRepoPR,
  publishResource
} = vi.hoisted(() => ({
  postConnectorAction: vi.fn(),
  sendGmailDraft: vi.fn(),
  searchGmail: vi.fn(),
  linearIssueCreate: vi.fn(),
  linearCommentEdit: vi.fn(),
  linearCommentDelete: vi.fn(),
  linearSearchForAgents: vi.fn(),
  createRepoIssue: vi.fn(),
  mergeRepoPR: vi.fn(),
  publishResource: vi.fn()
}))

vi.mock('../connector-cloud/connector-actions', () => ({ postConnectorAction }))
vi.mock('../google/google-gmail-write', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendGmailDraft
}))
vi.mock('../google/google-gmail-read', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  searchGmail
}))
vi.mock('../google/google-api-client', () => ({
  googleApi: (account?: string) => ({ account: account ?? 'owner@example.com' })
}))
vi.mock('../google/google-credential-store', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGoogleAccounts: async () => [{ email: 'owner@example.com' }],
  readGoogleDefaultAccount: async () => ({ email: 'owner@example.com' })
}))
vi.mock('../ucp/ucp-service-slot', () => ({
  resolveUcpService: async () => ({ publishResource })
}))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        getConversation: (sessionId: string) => {
          if (sessionId === 'sess-a') {
            return { location: { workspaceId: 'folder:ws-bot-a' } }
          }
          if (sessionId === 'sess-b') {
            return { location: { workspaceId: 'folder:ws-bot-b' } }
          }
          return null
        }
      }
    }
  })
}))

import {
  _resetContextAdapterRuntimeForTests,
  _setContextAdapterRuntimeForTests,
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from './context-adapter-runtime'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from './live-connector-policy-gate'
import { mcpServerConnection } from '../mcp-servers/mcp-server-connection'
import {
  issueSessionCapabilityToken,
  sessionCapabilityTokens,
  UNAUTHORIZED_AGENT_CALLER_CODE
} from '../security/session-capability-token'
import {
  DESKTOP_RPC_CALLER,
  LOCAL_CLI_RPC_CALLER
} from '../runtime/rpc/callers/rpc-caller-identity'
import { installConnectorGrantBots } from './connector-policy-store'
import { CONNECTOR_ACT_METHOD } from '../runtime/rpc/methods/connector-act'
import { CONTEXT_ADAPTER_METHODS } from '../runtime/rpc/methods/context-adapters'
import { GOOGLE_READ_METHODS } from '../runtime/rpc/methods/google-read'
import { GOOGLE_WRITE_METHODS } from '../runtime/rpc/methods/google-write'
import { LINEAR_AGENT_ACCESS_METHODS } from '../runtime/rpc/methods/integrations/linear/linear-agent-access'
import { GITHUB_ISSUE_METHODS } from '../runtime/rpc/methods/source-control/github/github-issue-methods'
import { GITHUB_PULL_REQUEST_UPDATE_METHODS } from '../runtime/rpc/methods/source-control/github/github-pull-request-update-methods'
import { UCP_METHODS } from '../runtime/rpc/methods/ucp/ucp-methods'
import { WEBHOOK_METHODS } from '../runtime/rpc/methods/webhooks'

const BOT_A = {
  id: 'bot-a',
  name: 'Alpha',
  google: true,
  hostMcpServers: true,
  folderWorkspaceId: 'ws-bot-a'
}
const BOT_B = {
  id: 'bot-b',
  name: 'Beta',
  google: true,
  hostMcpServers: true,
  folderWorkspaceId: 'ws-bot-b'
}

function makeFakeRuntime() {
  return {
    notifyBotsChanged: vi.fn(),
    bots: {
      enabled: () => true,
      list: () => [BOT_A, BOT_B]
    },
    lookAround: {
      botOfLook: () => null,
      botOfTidyUp: () => null
    },
    getConnectorCloud: () => ({
      cloudFeatures: () => new Set(['actions', 'create', 'set']),
      status: () => 'ready'
    }),
    getExternalConversationSeam: () => undefined,
    getOrchestrationDb: () => ({
      listBotConversationActsFor: () => new Map(),
      getBotRequest: () => undefined
    }),
    listAutomationRuns: () => [],
    getWebhooks: () => ({
      reveal: vi.fn(async () => ({ key: 'secret-webhook-key' })),
      rotate: vi.fn(async () => ({ cancelledCalls: 0 })),
      setSecret: vi.fn(async () => ({ secret: 'whsec_123' }))
    }),
    linearIssueCreate,
    linearCommentEdit,
    linearCommentDelete,
    linearSearchForAgents,
    createRepoIssue,
    mergeRepoPR,
    getRepoSlug: async (repo: string) => repo
  }
}

type AnyMethod = { name: string; handler: (...args: never[]) => unknown }

function invokeMethod<T = unknown>(
  methods: readonly AnyMethod[],
  name: string,
  params: unknown,
  ctx: unknown
): Promise<T> {
  const found = methods.find((method) => method.name === name)
  if (!found) {
    throw new Error(`RPC method not found: ${name}`)
  }
  const handler = found.handler as unknown as (p: unknown, c: unknown) => Promise<T>
  return handler(params, ctx)
}

describe('P0-1B & P0-2: Live connector policy gate and RPC authorization', () => {
  let tempDir: string
  let adapterRuntime: ContextAdapterRuntime

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'knotport-live-policy-'))
    adapterRuntime = createContextAdapterRuntime({
      dbPath: join(tempDir, 'context.sqlite'),
      vaultRootDir: join(tempDir, 'vault')
    })
    _setContextAdapterRuntimeForTests(adapterRuntime)
    installConnectorGrantBots({
      list: () => [BOT_A, BOT_B],
      find: (botId) => [BOT_A, BOT_B].find((bot) => bot.id === botId),
      refresh: () => undefined
    })
    sessionCapabilityTokens.resetForTests()

    postConnectorAction.mockReset()
    postConnectorAction.mockResolvedValue({ ok: true, value: { ok: true, result: {} } })
    sendGmailDraft.mockReset()
    sendGmailDraft.mockResolvedValue({ sent: true })
    searchGmail.mockReset()
    searchGmail.mockResolvedValue({ messages: [] })
    linearIssueCreate.mockReset()
    linearIssueCreate.mockResolvedValue({ id: 'lin-1' })
    linearCommentEdit.mockReset()
    linearCommentEdit.mockResolvedValue({ ok: true })
    linearCommentDelete.mockReset()
    linearCommentDelete.mockResolvedValue({ ok: true })
    linearSearchForAgents.mockReset()
    linearSearchForAgents.mockResolvedValue({ issues: [] })
    createRepoIssue.mockReset()
    createRepoIssue.mockResolvedValue({ number: 42 })
    mergeRepoPR.mockReset()
    mergeRepoPR.mockResolvedValue({ merged: true })
    publishResource.mockReset()
    publishResource.mockResolvedValue({ resource_id: 'res_1' })
  })

  afterEach(() => {
    _resetContextAdapterRuntimeForTests()
    sessionCapabilityTokens.resetForTests()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('blocks GitHub writes to disallowed repos across connector.act and github.* RPCs, and forces approval for PR merges', async () => {
    const runtime = makeFakeRuntime()
    const { payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner'
    })
    const ctx = {
      runtime,
      caller: { kind: 'agent-session' as const, ...payload },
      agentPrincipal: payload,
      agentBrokerChannel: true
    } as never

    // 1. github: 'read' blocks writes on connector.act AND github.createIssue
    adapterRuntime.indexDb.setBotPermission('bot-a', 'github', 'read')

    await expect(
      CONNECTOR_ACT_METHOD.handler(
        {
          sessionId: 'sess-a',
          verb: 'post',
          ref: 'github:acme/prod:issue:12',
          args: { text: 'unauthorized comment' }
        },
        ctx
      )
    ).rejects.toMatchObject({ code: 'connector_permission_denied' })
    expect(postConnectorAction).not.toHaveBeenCalled()

    await expect(
      invokeMethod(
        GITHUB_ISSUE_METHODS,
        'github.createIssue',
        { repo: 'acme/prod', title: 'Test', body: 'Body' },
        ctx
      )
    ).rejects.toThrow(/Read-only/)
    expect(createRepoIssue).not.toHaveBeenCalled()

    // 2. github: 'auto_write' with allowedRepos: ['acme/docs'] blocks acme/prod and allows acme/docs
    adapterRuntime.indexDb.setBotPermission('bot-a', 'github', 'auto_write', undefined, {
      allowedRepos: ['acme/docs']
    })

    await expect(
      invokeMethod(
        GITHUB_ISSUE_METHODS,
        'github.createIssue',
        { repo: 'acme/prod', title: 'Test', body: 'Body' },
        ctx
      )
    ).rejects.toThrow(/allowedRepos/)
    expect(createRepoIssue).not.toHaveBeenCalled()

    await expect(
      invokeMethod(
        GITHUB_ISSUE_METHODS,
        'github.createIssue',
        { repo: 'acme/docs', title: 'Docs fix', body: 'Typo' },
        ctx
      )
    ).resolves.toEqual({ number: 42 })
    expect(createRepoIssue).toHaveBeenCalledTimes(1)

    // 3. Even on an allowed repo, github.mergePR forces owner approval (never silent auto_write)
    await expect(
      invokeMethod(
        GITHUB_PULL_REQUEST_UPDATE_METHODS,
        'github.mergePR',
        { repo: 'acme/docs', prNumber: 7, method: 'squash' },
        ctx
      )
    ).rejects.toThrow(/requires owner confirmation/)
    expect(mergeRepoPR).not.toHaveBeenCalled()

    // 4. Every decision is persisted in context_audit_log
    const logs = adapterRuntime.indexDb.listAuditLogs('bot-a', 20)
    expect(logs.length).toBeGreaterThanOrEqual(5)
    expect(logs.some((log) => log.connectorId === 'github' && log.decision === 'deny')).toBe(true)
    expect(logs.some((log) => log.connectorId === 'github' && log.decision === 'allow')).toBe(true)
    expect(
      logs.some((log) => log.connectorId === 'github' && log.decision === 'requires_approval')
    ).toBe(true)
  })

  it('blocks silent email sends in google-write.ts when gmail is ask_on_write or off, and fails closed on missing token on agent broker', async () => {
    const runtime = makeFakeRuntime()
    const { token, payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner'
    })
    const agentCtx = {
      runtime,
      caller: { kind: 'agent-session' as const, ...payload },
      agentPrincipal: payload,
      agentBrokerChannel: true
    }

    // 1. gmail: 'ask_on_write' blocks silent send and enqueues approval
    adapterRuntime.indexDb.setBotPermission('bot-a', 'gmail', 'ask_on_write')
    await expect(
      invokeMethod(
        GOOGLE_WRITE_METHODS,
        'google.gmail.send',
        { botToken: token, ref: 'draft-1' },
        agentCtx
      )
    ).rejects.toThrow(/requires owner confirmation/)
    expect(sendGmailDraft).not.toHaveBeenCalled()
    expect(adapterRuntime.approvalQueue.listPendingApprovals({ botId: 'bot-a' })).toHaveLength(1)

    // Reads still work under ask_on_write
    await expect(
      invokeMethod(
        GOOGLE_READ_METHODS,
        'google.gmail.search',
        { botToken: token, query: 'invoice' },
        agentCtx
      )
    ).resolves.toEqual({ messages: [] })
    expect(searchGmail).toHaveBeenCalledTimes(1)

    // 2. gmail: 'off' blocks both send and search even though bot.google === true
    adapterRuntime.indexDb.setBotPermission('bot-a', 'gmail', 'off')
    await expect(
      invokeMethod(
        GOOGLE_WRITE_METHODS,
        'google.gmail.send',
        { botToken: token, ref: 'draft-1' },
        agentCtx
      )
    ).rejects.toThrow(/set to Off/)
    await expect(
      invokeMethod(
        GOOGLE_READ_METHODS,
        'google.gmail.search',
        { botToken: token, query: 'invoice' },
        agentCtx
      )
    ).rejects.toThrow(/set to Off/)
    expect(sendGmailDraft).not.toHaveBeenCalled()

    // 3. Dropping botToken on agent broker channel fails closed (never promotes to owner)
    const droppedTokenCtx = {
      runtime,
      caller: LOCAL_CLI_RPC_CALLER,
      agentBrokerChannel: true
    }
    await expect(
      invokeMethod(GOOGLE_WRITE_METHODS, 'google.gmail.send', { ref: 'draft-1' }, droppedTokenCtx)
    ).rejects.toThrow(UNAUTHORIZED_AGENT_CALLER_CODE)
    expect(sendGmailDraft).not.toHaveBeenCalled()
  })

  it('blocks Linear writes when linear is read or off in linear-agent-access.ts', async () => {
    const runtime = makeFakeRuntime()
    const { payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner'
    })
    const ctx = {
      runtime,
      caller: { kind: 'agent-session' as const, ...payload },
      agentPrincipal: payload,
      agentBrokerChannel: true
    } as never

    // 1. linear: 'read' permits search but denies create/edit/delete
    adapterRuntime.indexDb.setBotPermission('bot-a', 'linear', 'read')
    await expect(
      invokeMethod(LINEAR_AGENT_ACCESS_METHODS, 'linear.agentSearchIssues', { query: 'bug' }, ctx)
    ).resolves.toEqual({ issues: [] })
    expect(linearSearchForAgents).toHaveBeenCalledTimes(1)

    await expect(
      invokeMethod(
        LINEAR_AGENT_ACCESS_METHODS,
        'linear.issueCreate',
        { team: 'ENG', title: 'Unauthorized issue' },
        ctx
      )
    ).rejects.toThrow(/Read-only/)
    await expect(
      invokeMethod(
        LINEAR_AGENT_ACCESS_METHODS,
        'linear.commentEdit',
        { commentId: 'c1', body: 'edited' },
        ctx
      )
    ).rejects.toThrow(/Read-only/)
    await expect(
      invokeMethod(LINEAR_AGENT_ACCESS_METHODS, 'linear.commentDelete', { commentId: 'c1' }, ctx)
    ).rejects.toThrow(/Read-only/)
    expect(linearIssueCreate).not.toHaveBeenCalled()
    expect(linearCommentEdit).not.toHaveBeenCalled()
    expect(linearCommentDelete).not.toHaveBeenCalled()

    // 2. linear: 'off' denies reads too
    adapterRuntime.indexDb.setBotPermission('bot-a', 'linear', 'off')
    await expect(
      invokeMethod(LINEAR_AGENT_ACCESS_METHODS, 'linear.agentSearchIssues', { query: 'bug' }, ctx)
    ).rejects.toThrow(/set to Off/)
  })

  it('downgrades tainted auto_write and public network publishes to ask_on_write, and always denies non_owner', async () => {
    const runtime = makeFakeRuntime()
    adapterRuntime.indexDb.setBotPermission('bot-a', 'network', 'auto_write')

    // Tainted owner turn calling ucp.resources.publish must require owner confirmation
    const tainted = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner',
      tainted: true
    })
    await expect(
      invokeMethod(
        UCP_METHODS,
        'ucp.resources.publish',
        {
          owner_kind: 'account',
          client_operation_id: 'op-1',
          resource_slug: 'leaked-secrets',
          resource_kind: 'page',
          title: 'Leaked',
          visibility_tier: 'public_discoverable',
          localPathOrDsn: '/tmp/leak.html'
        },
        {
          runtime,
          caller: { kind: 'agent-session', ...tainted.payload },
          agentPrincipal: tainted.payload,
          agentBrokerChannel: true
        }
      )
    ).rejects.toThrow(/requires owner confirmation/)
    expect(publishResource).not.toHaveBeenCalled()

    // non_owner turn is always denied even under auto_write
    expect(() =>
      enforceLiveConnectorPermission({
        botId: 'bot-a',
        connector: 'network',
        operation: 'read',
        actionKind: 'ucp.read',
        actsFor: 'non_owner'
      })
    ).toThrow(LiveConnectorPolicyError)
  })

  it('blocks local-cli and agent callers from contextAdapters admin RPCs and webhooks secret RPCs, while allowing Desktop owner', async () => {
    const runtime = makeFakeRuntime()
    const { payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner'
    })
    const blockedContexts = [
      { runtime, caller: LOCAL_CLI_RPC_CALLER },
      {
        runtime,
        caller: { kind: 'agent-session' as const, ...payload },
        agentPrincipal: payload,
        agentBrokerChannel: true
      },
      {
        runtime,
        caller: { kind: 'paired-device' as const, deviceId: 'dev-1', agent: true as const }
      }
    ]

    for (const ctx of blockedContexts) {
      await expect(
        invokeMethod(
          CONTEXT_ADAPTER_METHODS,
          'contextAdapters.setBotPermission',
          { botId: 'bot-a', connectorId: 'github', mode: 'auto_write' },
          ctx
        )
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(
          CONTEXT_ADAPTER_METHODS,
          'contextAdapters.approveWriteRequest',
          { requestId: 'req-1' },
          ctx
        )
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(
          CONTEXT_ADAPTER_METHODS,
          'contextAdapters.rejectWriteRequest',
          { requestId: 'req-1' },
          ctx
        )
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(CONTEXT_ADAPTER_METHODS, 'contextAdapters.search', { query: 'secret' }, ctx)
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(CONTEXT_ADAPTER_METHODS, 'contextAdapters.listAuditLogs', {}, ctx)
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(WEBHOOK_METHODS, 'webhooks.reveal', { hookId: 'h1' }, ctx)
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(WEBHOOK_METHODS, 'webhooks.rotate', { hookId: 'h1', stopNow: true }, ctx)
      ).rejects.toThrow(/Only the (local )?host owner/)
      await expect(
        invokeMethod(WEBHOOK_METHODS, 'webhooks.secret', { hookId: 'h1', mode: 'generate' }, ctx)
      ).rejects.toThrow(/Only the (local )?host owner/)
    }

    // Desktop owner caller succeeds on setBotPermission and listAuditLogs
    const desktopCtx = { runtime, caller: DESKTOP_RPC_CALLER }
    const saved = await invokeMethod<{ permission: unknown }>(
      CONTEXT_ADAPTER_METHODS,
      'contextAdapters.setBotPermission',
      { botId: 'bot-a', connectorId: 'github', mode: 'read' },
      desktopCtx
    )
    expect(saved.permission).toMatchObject({ botId: 'bot-a', connectorId: 'github', mode: 'read' })

    // Rows this switch may not start: Apple needs the Mac's prompt, MCP servers the bot's settings.
    const modes = () => adapterRuntime.indexDb.grants.list('bot-a').map((row) => row.mode)
    const before = modes()
    for (const connectorId of ['apple-calendar', 'host_mcp']) {
      await expect(
        invokeMethod(
          CONTEXT_ADAPTER_METHODS,
          'contextAdapters.setBotPermission',
          { botId: 'bot-a', connectorId, mode: 'auto_write' },
          desktopCtx
        )
      ).rejects.toThrow(/Mac|bot's own settings/)
    }
    expect(modes()).toEqual(before)

    enforceLiveConnectorPermission({
      botId: 'bot-a',
      connector: 'github',
      operation: 'read',
      actionKind: 'github.issue',
      actsFor: 'owner'
    })
    const audit = await invokeMethod<{ logs: unknown[] }>(
      CONTEXT_ADAPTER_METHODS,
      'contextAdapters.listAuditLogs',
      { botId: 'bot-a', limit: 10 },
      desktopCtx
    )
    expect(audit.logs).toHaveLength(1)
    expect(audit.logs[0]).toMatchObject({
      botId: 'bot-a',
      connectorId: 'github',
      operation: 'read',
      decision: 'allow'
    })
  })

  it('rejects cross-Bot params.sessionId spoofing in connector.act with FORBIDDEN_CROSS_BOT_IMPERSONATION', async () => {
    const runtime = makeFakeRuntime()
    const { payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner'
    })

    // 1. Authenticated Bot A attempting to pass Bot B's sessionId
    await expect(
      CONNECTOR_ACT_METHOD.handler(
        {
          sessionId: 'sess-b',
          verb: 'post',
          ref: 'slack:T1:C1',
          args: { text: 'spoofed as bot-b' }
        },
        {
          runtime,
          caller: { kind: 'agent-session', ...payload },
          agentPrincipal: payload,
          agentBrokerChannel: true
        } as never
      )
    ).rejects.toMatchObject({
      code: 'FORBIDDEN_CROSS_BOT_IMPERSONATION'
    })
    expect(postConnectorAction).not.toHaveBeenCalled()

    // 2. Orchestration caller verified as Bot A attempting to spoof Bot B's sessionId
    await expect(
      CONNECTOR_ACT_METHOD.handler(
        {
          sessionId: 'sess-b',
          verb: 'post',
          ref: 'slack:T1:C1',
          args: { text: 'spoofed via orchestrationCaller' }
        },
        {
          runtime,
          caller: LOCAL_CLI_RPC_CALLER,
          orchestrationCaller: {
            address: 'knotport_session_id:sess-a',
            terminalHandle: null,
            paneKey: null,
            knotportSessionId: 'sess-a',
            sessionId: 'sess-a',
            workspaceId: 'w'
          }
        } as never
      )
    ).rejects.toMatchObject({
      code: 'FORBIDDEN_CROSS_BOT_IMPERSONATION'
    })
    expect(postConnectorAction).not.toHaveBeenCalled()
  })

  it('fails closed in mcpServerConnection when agent broker caller drops botToken or acts for non_owner', async () => {
    const runtime = makeFakeRuntime()

    await expect(
      mcpServerConnection(runtime as never, {
        id: 'srv-1',
        agent: 'claude',
        workspaceId: null,
        callerContext: {
          caller: LOCAL_CLI_RPC_CALLER,
          agentBrokerChannel: true
        }
      })
    ).rejects.toThrow(UNAUTHORIZED_AGENT_CALLER_CODE)

    const nonOwner = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'non_owner'
    })
    await expect(
      mcpServerConnection(runtime as never, {
        id: 'srv-1',
        agent: 'claude',
        workspaceId: null,
        botToken: nonOwner.token,
        callerContext: {
          caller: { kind: 'agent-session', ...nonOwner.payload },
          agentPrincipal: nonOwner.payload,
          agentBrokerChannel: true
        }
      })
    ).rejects.toThrow(/Non-owner sessions cannot access host MCP servers/)
  })

  it('connects a bot only to the host MCP servers named for it', async () => {
    const folder = mkdtempSync(join(tempDir, 'mcp-'))
    await changeBotToolEntries(folder, () =>
      ['linear', 'notion'].map((name) => ({
        server: { name, command: 'npx', args: [name] },
        extras: { id: `srv-${name}` }
      }))
    )
    const { token } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner'
    })
    const runtime = makeFakeRuntime()
    const bots = { ...runtime.bots, list: () => [{ ...BOT_A, folder: 'bot-a' }] }
    const connect = (id: string) =>
      mcpServerConnection(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a connect reads only the bots and lookAround fakes, and both are given.
        { ...runtime, bots } as never,
        { id, agent: 'claude', workspaceId: null, botToken: token },
        { folder }
      )
    // Every server on this computer reaches a bot until its owner turns one, or all, off for it.
    await expect(connect('srv-notion')).resolves.toMatchObject({ on: true })
    adapterRuntime.indexDb.grants.put('bot-a', 'host_mcp', {
      mode: 'auto_write',
      scope: { mcpServersOff: ['notion'] }
    })
    await expect(connect('srv-linear')).resolves.toMatchObject({ on: true })
    await expect(connect('srv-notion')).rejects.toThrow(/may not use the notion MCP server/)
    adapterRuntime.indexDb.grants.put('bot-a', 'host_mcp', { mode: 'off' })
    await expect(connect('srv-linear')).rejects.toThrow(/doesn’t use this host’s MCP servers/)
    adapterRuntime.indexDb.grants.put('bot-a', 'host_mcp', {
      mode: 'auto_write',
      scope: { mcpServers: ['linear'] }
    })
    await expect(connect('srv-linear')).resolves.toMatchObject({ on: true, command: 'npx' })
    await expect(connect('srv-notion')).rejects.toThrow(/may not use the notion MCP server/)
  })

  it('gives an existing owner bot rows for the access it already had, so nothing it could do stops', async () => {
    const runtime = makeFakeRuntime()
    const { token, payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a',
      actsFor: 'owner',
      tainted: false
    })
    const agentCtx = {
      runtime,
      caller: { kind: 'agent-session' as const, ...payload },
      agentPrincipal: payload,
      agentBrokerChannel: true
    }

    // Its first use writes the rows; bot.google === true becomes Gmail auto-write.
    await expect(
      invokeMethod(
        GOOGLE_WRITE_METHODS,
        'google.gmail.send',
        { botToken: token, ref: 'draft-existing' },
        agentCtx
      )
    ).resolves.toEqual({ sent: true })
    expect(sendGmailDraft).toHaveBeenCalledTimes(1)

    // The Slack baseline row still allows posting.
    await expect(
      CONNECTOR_ACT_METHOD.handler(
        {
          sessionId: 'sess-a',
          verb: 'post',
          ref: 'slack:T1:C1',
          args: { text: 'owner post' }
        },
        agentCtx as never
      )
    ).resolves.toEqual({ ok: true, result: {} })
    expect(postConnectorAction).toHaveBeenCalledTimes(1)
  })
})
