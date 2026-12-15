import { wrapAgentSpawnWithWorkspaceSandbox } from './universal-agent-sandbox'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { adoptSessionToolCaller } from '../../cli/runtime/session-tool-caller'
import {
  antigravitySessionEnvDir,
  publishAntigravitySessionToolEnv
} from '../antigravity/antigravity-session-tool-env'
import { botOfToken } from '../bots/bot-of-caller'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { SharedToolProcessSession } from '../runtime/agent-session/environment/shared-tool-process-callers'
import {
  sealStructuredSessionChild,
  withoutCallerIdentity
} from '../runtime/agent-session/environment/structured-session-child-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import {
  BOT_TOOLS_TOKEN_ENV,
  KNOTPORT_AGENT_SESSION_ID_ENV,
  KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { defineMethod } from '../runtime/rpc/core'
import { WORKTREE_CATALOG_METHODS } from '../runtime/rpc/methods/workspaces/worktree-catalog-methods'
import { FOLDER_WORKSPACE_METHODS } from '../runtime/rpc/methods/workspaces/folder-workspace'
import { WORKTREE_SHOW_METHOD } from '../runtime/rpc/methods/workspaces/worktree-show-method'
import { STRUCTURED_AGENT_SESSION_TOOL_CALLER_METHODS } from '../runtime/rpc/methods/structured-sessions/identity/structured-agent-session-tool-caller'
import { readRuntimeMetadata } from '../runtime/rpc/server/runtime-metadata'
import { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { sendRequest } from '../runtime/rpc/server/runtime-rpc-test-harness'
import {
  issueSessionCapabilityToken,
  revokeBotSessionTokens,
  revokeSessionToken,
  SessionCapabilityTokenRegistry,
  sessionCapabilityTokens,
  UNAUTHORIZED_AGENT_CALLER_CODE,
  verifySessionCapabilityToken
} from './session-capability-token'

const BOT_A = { id: 'bot-a', name: 'Alpha', google: true, hostMcpServers: true }
const BOT_B = { id: 'bot-b', name: 'Beta', google: false, hostMcpServers: false }

function fakeBotRuntime() {
  return {
    bots: {
      enabled: () => true,
      list: () => [BOT_A, BOT_B] as never
    }
  }
}

describe('SessionCapabilityTokenRegistry', () => {
  afterEach(() => {
    sessionCapabilityTokens.resetForTests()
  })

  it('issues and verifies signed tokens with exact principal fields', () => {
    const { token, payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-123',
      actsFor: 'owner',
      tainted: true,
      ttlMs: 60_000
    })

    const verified = verifySessionCapabilityToken(token)
    expect(verified).toEqual({
      ok: true,
      payload: expect.objectContaining({
        principalKind: 'bot',
        botId: 'bot-a',
        sessionId: 'sess-123',
        actsFor: 'owner',
        tainted: true,
        tokenId: payload.tokenId
      })
    })
  })

  it('rejects tampered payloads, forged signatures, expired tokens, and revoked tokens', () => {
    let now = 1_700_000_000_000
    const registry = new SessionCapabilityTokenRegistry({ now: () => now })
    const { token, payload } = registry.issue({
      principalKind: 'worker',
      botId: 'bot-a',
      sessionId: 'sess-1',
      actsFor: 'non_owner',
      ttlMs: 5_000
    })

    // Tamper with payload while keeping signature
    const parts = token.split('.')
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...payload, actsFor: 'owner', botId: 'bot-b' }),
      'utf8'
    ).toString('base64url')
    expect(registry.verify(`${parts[0]}.${tamperedPayload}.${parts[2]}`)).toEqual({
      ok: false,
      reason: 'invalid_signature'
    })

    // Tamper with signature
    expect(registry.verify(`${parts[0]}.${parts[1]}.AAAA`)).toEqual({
      ok: false,
      reason: 'invalid_signature'
    })

    // Expire token
    now += 6_000
    expect(registry.verify(token)).toEqual({ ok: false, reason: 'expired' })

    // Individual token revocation
    const fresh = registry.issue({
      principalKind: 'automation',
      botId: 'bot-a',
      sessionId: 'sess-2',
      actsFor: 'owner',
      ttlMs: 60_000
    })
    expect(registry.verify(fresh.token).ok).toBe(true)
    registry.revokeSessionToken(fresh.payload.tokenId)
    expect(registry.verify(fresh.token)).toEqual({ ok: false, reason: 'revoked' })
  })

  it('instantaneously invalidates all active tokens for a bot via revokeBotSessionTokens', () => {
    const tokenA1 = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a1',
      actsFor: 'owner'
    })
    const tokenA2 = issueSessionCapabilityToken({
      principalKind: 'worker',
      botId: 'bot-a',
      sessionId: 'sess-a2',
      actsFor: 'owner'
    })
    const tokenB = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-b',
      sessionId: 'sess-b1',
      actsFor: 'owner'
    })

    revokeBotSessionTokens('bot-a')

    expect(verifySessionCapabilityToken(tokenA1.token)).toEqual({ ok: false, reason: 'revoked' })
    expect(verifySessionCapabilityToken(tokenA2.token)).toEqual({ ok: false, reason: 'revoked' })
    expect(verifySessionCapabilityToken(tokenB.token).ok).toBe(true)

    // Newly issued token after revocation is accepted
    const tokenA3 = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-a3',
      actsFor: 'owner'
    })
    expect(verifySessionCapabilityToken(tokenA3.token).ok).toBe(true)
  })
})

describe('botOfToken fail-closed enforcement', () => {
  afterEach(() => {
    sessionCapabilityTokens.resetForTests()
  })

  it('fails closed instead of promoting to owner when botToken is dropped on the agent broker channel', () => {
    const runtime = fakeBotRuntime()
    expect(
      botOfToken(runtime, undefined, undefined, { botOf: () => null }, { agentBrokerChannel: true })
    ).toEqual({
      kind: 'unauthorized',
      reason: 'missing_capability_token'
    })

    expect(
      botOfToken(
        runtime,
        undefined,
        undefined,
        { botOf: () => null },
        {
          caller: {
            kind: 'agent-session',
            principalKind: 'bot',
            botId: 'bot-a',
            sessionId: 'sess-1',
            actsFor: 'owner',
            tainted: false
          }
        }
      )
    ).toEqual({
      kind: 'unauthorized',
      reason: 'missing_capability_token'
    })

    expect(
      botOfToken(
        runtime,
        undefined,
        undefined,
        { botOf: () => null },
        { caller: { kind: 'local-cli' }, requireTokenForAgentCaller: true }
      )
    ).toEqual({
      kind: 'unauthorized',
      reason: 'missing_capability_token'
    })
  })

  it('resolves exact bot + principal from valid capability tokens and rejects revoked/tampered tokens', () => {
    const runtime = fakeBotRuntime()
    const { token, payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: 'bot-a',
      sessionId: 'sess-9',
      actsFor: 'non_owner',
      tainted: true
    })

    const resolved = botOfToken(runtime, token, undefined, { botOf: () => null })
    expect(resolved).toEqual({
      kind: 'bot',
      bot: BOT_A,
      principal: payload
    })

    revokeSessionToken(payload.tokenId)
    expect(botOfToken(runtime, token, undefined, { botOf: () => null })).toEqual({
      kind: 'unauthorized',
      reason: 'revoked'
    })

    // Human owner shell on owner channel (no agent broker flag) still resolves owner
    expect(botOfToken(runtime, undefined, undefined, { botOf: () => null })).toEqual({
      kind: 'owner'
    })
  })
})

describe('Agent Broker RPC socket enforcement', () => {
  afterEach(() => {
    sessionCapabilityTokens.resetForTests()
  })

  it('rejects missing, owner, tampered, and revoked tokens with UNAUTHORIZED_AGENT_CALLER and authenticates valid tokens', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'knotport-agent-broker-rpc-'))
    const runtime = new KnotportRuntimeService()
    const whoamiMethod = defineMethod({
      name: 'test.whoami',
      permission: 'workspace',
      share: 'not-shared',
      params: null,
      handler: (_params, ctx) => ({
        caller: ctx.caller,
        agentPrincipal: ctx.agentPrincipal ?? null,
        agentBrokerChannel: ctx.agentBrokerChannel ?? false
      })
    })
    const server = new KnotportRuntimeRpcServer({
      runtime,
      methods: [
        whoamiMethod,
        ...STRUCTURED_AGENT_SESSION_TOOL_CALLER_METHODS,
        ...WORKTREE_CATALOG_METHODS,
        ...FOLDER_WORKSPACE_METHODS,
        WORKTREE_SHOW_METHOD
      ],
      userDataPath
    })
    const extraDirs: string[] = [userDataPath]

    await server.start()
    try {
      const metadata = readRuntimeMetadata(userDataPath)
      const ownerEndpoint = metadata!.transports[0]!.endpoint
      const brokerEndpoint = metadata!.agentBrokerTransport!.endpoint
      expect(brokerEndpoint).not.toBe(ownerEndpoint)

      const worker = wrapAgentSpawnWithWorkspaceSandbox({
        command: '/bin/sh',
        args: [],
        sessionId: 'fixture-owner-worker',
        actsFor: 'owner',
        workspaceSandboxEnabled: true,
        cwd: userDataPath,
        homeDir: userDataPath,
        binaryPath: process.execPath,
        platform: 'darwin',
        shimDir: join(userDataPath, 'shims'),
        env: { HOME: userDataPath }
      })
      expect(worker.env[AGENT_RPC_ENDPOINT_ENV]).toBe(brokerEndpoint)
      const capability = worker.env[AGENT_CAPABILITY_TOKEN_ENV]!
      expect(verifySessionCapabilityToken(capability)).toMatchObject({
        ok: true,
        payload: {
          principalKind: 'worker',
          sessionId: 'fixture-owner-worker',
          sessionToolsOnly: true
        }
      })
      for (const method of ['worktree.list', 'folderWorkspace.list']) {
        const listed = await sendRequest(brokerEndpoint, {
          id: method,
          method,
          authToken: capability,
          params: {}
        })
        expect(listed).toMatchObject({ ok: true })
      }
      const absent = await sendRequest(brokerEndpoint, {
        id: 'current',
        method: 'worktree.show',
        authToken: capability,
        params: { worktree: 'missing-fixture' }
      })
      expect(absent).toMatchObject({ ok: false })
      expect(absent).not.toMatchObject({ error: { code: UNAUTHORIZED_AGENT_CALLER_CODE } })
      for (const endpoint of [brokerEndpoint, ownerEndpoint]) {
        const refused = await sendRequest(endpoint, {
          id: 'refuse-admin',
          authToken: capability,
          method: 'test.whoami'
        })
        expect(refused).toMatchObject({
          ok: false,
          error: { code: UNAUTHORIZED_AGENT_CALLER_CODE }
        })
      }
      const refusedOther = await sendRequest(brokerEndpoint, {
        id: 'refuse-other',
        authToken: capability,
        method: 'orchestration.check',
        orchestrationCompatibilityEvidence: { agentSessionId: 'another-session' }
      })
      expect(refusedOther).toMatchObject({
        ok: false,
        error: { code: UNAUTHORIZED_AGENT_CALLER_CODE }
      })
      // 1. Missing token on agent broker fails closed
      const missingRes = await sendRequest(brokerEndpoint, {
        id: 'req_missing',
        authToken: '',
        method: 'test.whoami'
      })
      expect(missingRes).toMatchObject({
        ok: false,
        error: { code: UNAUTHORIZED_AGENT_CALLER_CODE }
      })

      // 2. Raw owner authToken is REJECTED on the agent broker socket
      const ownerTokenOnBroker = await sendRequest(brokerEndpoint, {
        id: 'req_owner_on_broker',
        authToken: metadata!.authToken!,
        method: 'test.whoami'
      })
      expect(ownerTokenOnBroker).toMatchObject({
        ok: false,
        error: { code: UNAUTHORIZED_AGENT_CALLER_CODE }
      })

      // 3. Valid signed session capability token authenticates on agent broker socket
      const { token } = issueSessionCapabilityToken({
        principalKind: 'bot',
        botId: 'bot-a',
        sessionId: 'sess-broker-1',
        actsFor: 'owner',
        tainted: false
      })
      const validRes = await sendRequest(brokerEndpoint, {
        id: 'req_valid',
        authToken: token,
        method: 'test.whoami'
      })
      expect(validRes).toMatchObject({
        ok: true,
        result: {
          caller: {
            kind: 'agent-session',
            principalKind: 'bot',
            botId: 'bot-a',
            sessionId: 'sess-broker-1',
            actsFor: 'owner',
            tainted: false
          },
          agentPrincipal: {
            botId: 'bot-a',
            sessionId: 'sess-broker-1',
            actsFor: 'owner'
          },
          agentBrokerChannel: true
        }
      })

      // 4. Instant revocation via Kill Switch rejects subsequent broker calls
      revokeBotSessionTokens('bot-a')
      const revokedRes = await sendRequest(brokerEndpoint, {
        id: 'req_revoked',
        authToken: token,
        method: 'test.whoami'
      })
      expect(revokedRes).toMatchObject({
        ok: false,
        error: { code: UNAUTHORIZED_AGENT_CALLER_CODE }
      })

      // 5. Interactive owner CLI still works on the owner control socket
      const ownerRes = await sendRequest(ownerEndpoint, {
        id: 'req_owner',
        authToken: metadata!.authToken!,
        method: 'test.whoami'
      })
      expect(ownerRes).toMatchObject({
        ok: true,
        result: {
          caller: { kind: 'local-cli' },
          agentPrincipal: null,
          agentBrokerChannel: false
        }
      })

      // 6. Spawned Bot sessions automatically receive a signed capability token + broker endpoint
      const grant = await botToolRelay.grant('bot-a', {})
      const sealed = sealStructuredSessionChild({
        sessionId: 'sess-auto-bot-1',
        spawnToken: 'spawn-1',
        env: { [BOT_TOOLS_TOKEN_ENV]: grant.token },
        inheritedEnvToDelete: []
      })
      const autoToken = sealed.env[AGENT_CAPABILITY_TOKEN_ENV]
      expect(autoToken).toBeTruthy()
      expect(sealed.env[AGENT_RPC_ENDPOINT_ENV]).toBe(brokerEndpoint)
      expect(sealed.commandEnv[AGENT_CAPABILITY_TOKEN_ENV]).toBe(autoToken)

      const autoBotRes = await sendRequest(brokerEndpoint, {
        id: 'req_auto_bot',
        authToken: autoToken!,
        method: 'test.whoami'
      })
      expect(autoBotRes).toMatchObject({
        ok: true,
        result: {
          caller: {
            kind: 'agent-session',
            botId: 'bot-a',
            sessionId: 'sess-auto-bot-1',
            actsFor: 'owner'
          }
        }
      })

      const stripped = withoutCallerIdentity(sealed.env, [])
      expect(stripped.env[AGENT_CAPABILITY_TOKEN_ENV]).toBeUndefined()
      expect(stripped.env[AGENT_RPC_ENDPOINT_ENV]).toBeUndefined()
      expect(stripped.envToDelete).toContain(AGENT_CAPABILITY_TOKEN_ENV)
      expect(stripped.envToDelete).toContain(AGENT_RPC_ENDPOINT_ENV)

      // 7. Codex commandsOnly bot launch keeps capability token + broker endpoint in commandEnv only
      const codexSealed = sealStructuredSessionChild({
        sessionId: 'sess-codex-bot-1',
        spawnToken: 'spawn-codex-1',
        env: {},
        commandEnv: { [BOT_TOOLS_TOKEN_ENV]: grant.token },
        inheritedEnvToDelete: []
      })
      expect(codexSealed.env[AGENT_CAPABILITY_TOKEN_ENV]).toBeUndefined()
      expect(codexSealed.env[AGENT_RPC_ENDPOINT_ENV]).toBeUndefined()
      expect(codexSealed.commandEnv[AGENT_CAPABILITY_TOKEN_ENV]).toMatch(/^kp_sct_v1\./)
      expect(codexSealed.commandEnv[AGENT_RPC_ENDPOINT_ENV]).toBe(brokerEndpoint)

      // 8. Shared Antigravity ACP bot session publishes mode-0600 file with capability token + broker
      //    endpoint, authenticates agentSession.toolCaller over the broker, blocks cross-bot token trades,
      //    and revokes the capability token when the session ends.
      const appDataDir = mkdtempSync(join(tmpdir(), 'knotport-agy-broker-e2e-'))
      extraDirs.push(appDataDir)
      const grantB = await botToolRelay.grant('bot-b', {})
      const sealedTomorrow = sealStructuredSessionChild({
        sessionId: 'sess-tomorrow-1',
        spawnToken: 'spawn-tomorrow-1',
        env: {
          [BOT_TOOLS_TOKEN_ENV]: grant.token,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          KNOTPORT_USER_DATA_PATH: userDataPath
        },
        inheritedEnvToDelete: []
      })
      const sealedOther = sealStructuredSessionChild({
        sessionId: 'sess-other-1',
        spawnToken: 'spawn-other-1',
        env: {
          [BOT_TOOLS_TOKEN_ENV]: grantB.token,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          KNOTPORT_USER_DATA_PATH: userDataPath
        },
        inheritedEnvToDelete: []
      })
      const sharedSpec = {
        sharedToolProcess: { publishSessionEnv: publishAntigravitySessionToolEnv }
      }
      const tomorrowSession = SharedToolProcessSession.forLaunch(sharedSpec, sealedTomorrow.env)!
      const otherSession = SharedToolProcessSession.forLaunch(sharedSpec, sealedOther.env)!
      await tomorrowSession.publishFor({ link: { handle: { nativeId: 'conv-tomorrow-1' } } })
      await otherSession.publishFor({ link: { handle: { nativeId: 'conv-other-1' } } })

      const publishedPath = join(
        antigravitySessionEnvDir(sealedTomorrow.env),
        'conv-tomorrow-1.json'
      )
      expect(statSync(publishedPath).mode & 0o777).toBe(0o600)

      // Shared `agy acp` process starts with stripped env (no caller identity, no capability token, no broker endpoint).
      const sharedProcEnv = withoutCallerIdentity(sealedTomorrow.env, []).env
      const cliEnv: NodeJS.ProcessEnv = {
        ...sharedProcEnv,
        [KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV]: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-tomorrow-1'
      }
      await adoptSessionToolCaller(cliEnv, async (toolToken) => {
        const endpoint = cliEnv[AGENT_RPC_ENDPOINT_ENV]
        const capToken = cliEnv[AGENT_CAPABILITY_TOKEN_ENV]
        expect(endpoint).toBe(brokerEndpoint)
        expect(capToken).toMatch(/^kp_sct_v1\./)
        const traded = await sendRequest(endpoint!, {
          id: 'req_trade_tomorrow',
          authToken: capToken!,
          method: 'agentSession.toolCaller',
          params: { token: toolToken }
        })
        expect(traded.ok).toBe(true)
        return traded.result
      })
      expect(cliEnv[KNOTPORT_AGENT_SESSION_ID_ENV]).toBe('sess-tomorrow-1')
      expect(cliEnv[AGENT_RPC_ENDPOINT_ENV]).toBe(brokerEndpoint)
      expect(cliEnv[AGENT_CAPABILITY_TOKEN_ENV]).toMatch(/^kp_sct_v1\./)

      // Subsequent RPC over the broker authenticates as Tomorrow's exact bot/session principal.
      const whoamiTomorrow = await sendRequest(cliEnv[AGENT_RPC_ENDPOINT_ENV]!, {
        id: 'req_tomorrow_whoami',
        authToken: cliEnv[AGENT_CAPABILITY_TOKEN_ENV]!,
        method: 'test.whoami'
      })
      expect(whoamiTomorrow).toMatchObject({
        ok: true,
        result: {
          caller: {
            kind: 'agent-session',
            botId: 'bot-a',
            sessionId: 'sess-tomorrow-1',
            actsFor: 'owner'
          },
          agentBrokerChannel: true
        }
      })

      // Cross-bot token trade over the agent broker must fail closed.
      const otherCliEnv: NodeJS.ProcessEnv = {
        [KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV]: 'antigravity',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-other-1',
        KNOTPORT_USER_DATA_PATH: userDataPath
      }
      let otherToolToken = ''
      await adoptSessionToolCaller(otherCliEnv, async (toolToken) => {
        otherToolToken = toolToken
        const traded = await sendRequest(otherCliEnv[AGENT_RPC_ENDPOINT_ENV]!, {
          id: 'req_trade_other',
          authToken: otherCliEnv[AGENT_CAPABILITY_TOKEN_ENV]!,
          method: 'agentSession.toolCaller',
          params: { token: toolToken }
        })
        return traded.result
      })
      const crossBotTrade = await sendRequest(brokerEndpoint, {
        id: 'req_cross_bot_trade',
        authToken: cliEnv[AGENT_CAPABILITY_TOKEN_ENV]!,
        method: 'agentSession.toolCaller',
        params: { token: otherToolToken }
      })
      expect(crossBotTrade.ok).toBe(false)

      // Ending the session revokes its capability token immediately.
      const endedCapToken = cliEnv[AGENT_CAPABILITY_TOKEN_ENV]!
      tomorrowSession.end()
      otherSession.end()
      const afterEndRes = await sendRequest(brokerEndpoint, {
        id: 'req_after_end',
        authToken: endedCapToken,
        method: 'test.whoami'
      })
      expect(afterEndRes).toMatchObject({
        ok: false,
        error: {
          code: UNAUTHORIZED_AGENT_CALLER_CODE,
          message: expect.stringContaining('revoked')
        }
      })
    } finally {
      await server.stop()
      for (const dir of extraDirs) {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })
})
