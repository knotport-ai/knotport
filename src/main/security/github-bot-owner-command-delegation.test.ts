import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sendRequest } from '../../cli/runtime/connection/transport'
import { OrchestrationRequestEvidence } from '../../cli/orchestration/identity/orchestration-compatibility-envelope'
import { BOT_TOOLS_TOKEN_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../shared/security/agent-capability-env'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { sealStructuredSessionChildAsync } from '../runtime/agent-session/environment/structured-session-child-env'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { githubWorkerInitiator } from '../runtime/orchestration/workers/launch/worker-github-authority'
import { defineMethod } from '../runtime/rpc/core'
import { readRuntimeMetadata } from '../runtime/rpc/server/runtime-metadata'
import { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { recordBotOwnerGithubSend, reserveBotOwnerGithubTurn } from './github-bot-owner-turn'
import { injectSandboxAgentCapabilities } from './github-broker-scope'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { issueSessionCapabilityToken } from './session-capability-token'

it('authenticates the actual sealed Codex CLI parent for one live Bot owner turn', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'kp-cli-owner-'))
  const method = defineMethod({
    name: 'test.workerOrigin',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: (_params, ctx) => {
      const origin = githubWorkerInitiator(ctx)
      return origin?.source === 'delegated' ? origin.scope.repository : null
    }
  })
  const server = new KnotportRuntimeRpcServer({
    runtime: new KnotportRuntimeService(),
    userDataPath,
    methods: [method]
  })
  const botId = 'fixture-codex-owner'
  const sessionId = 'fixture-owner-session'
  const spawnToken = 'fixture-spawn'
  const messageId = 'fixture-send'
  const scope = {
    repository: 'fixture/repo',
    botProjectId: 'fixture-project',
    botGrantId: 'fixture-grant'
  }
  recordBotOwnerGithubSend(sessionId, messageId, { botId, scope, currentScope: () => scope })
  const turn = reserveBotOwnerGithubTurn(sessionId, messageId, spawnToken, 1, true)
  if (!turn) {
    throw new Error('Missing fixture owner turn')
  }
  try {
    await server.start()
    const metadata = readRuntimeMetadata(userDataPath)
    if (!metadata?.agentBrokerTransport) {
      throw new Error('Missing fixture agent broker')
    }
    const brokerTransport = metadata.agentBrokerTransport
    const { token: botToken } = await botToolRelay.grant(botId, {})
    const commandEnv = { [BOT_TOOLS_TOKEN_ENV]: botToken }
    const sandbox: AgentSandboxLaunchOptions = {
      sessionId,
      actsFor: 'owner' as const,
      botId,
      githubBrokerScope: { ...scope, botTurnSpawnToken: spawnToken }
    }
    const seal = (spawn: string, launch = sandbox) =>
      sealStructuredSessionChildAsync({
        sessionId,
        spawnToken: spawn,
        sandbox: launch,
        env: {},
        commandEnv,
        inheritedEnvToDelete: []
      })
    const mismatched = await seal('other-spawn')
    const unscoped = await seal('unscoped-spawn', { ...sandbox, githubBrokerScope: undefined })
    const sealed = await seal(spawnToken)
    const commandToken = sealed.commandEnv[AGENT_CAPABILITY_TOKEN_ENV]
    expect(Boolean(commandToken)).toBe(true)
    expect(sealed.env[AGENT_CAPABILITY_TOKEN_ENV]).toBeUndefined()
    expect(
      injectSandboxAgentCapabilities(sealed.env, metadata.agentBrokerTransport.endpoint, sandbox, {
        enabled: true,
        writable: true
      })
    ).toBe(true)
    expect(sealed.env[AGENT_CAPABILITY_TOKEN_ENV] === commandToken).toBe(false)
    expect(turn.claimConnection()).toBe(true)
    const ask = (env: Record<string, string>) =>
      sendRequest(
        { ...metadata, transports: [brokerTransport] },
        method.name,
        null,
        2000,
        new OrchestrationRequestEvidence(env).envelopeFor('orchestration.workerStart', {
          mutation: true,
          remote: false,
          requestId: undefined
        }),
        undefined,
        { agentCapabilityToken: env[AGENT_CAPABILITY_TOKEN_ENV] }
      )
    await expect(ask(sealed.commandEnv)).resolves.toMatchObject({ ok: true, result: null })
    expect(turn.beginInput(messageId, 'fixture-thread')).toBe(true)
    turn.observe('turn/started', 'fixture-thread', 'fixture-turn')
    turn.acknowledgeInput('fixture-turn')
    const { token: unrelated } = issueSessionCapabilityToken({
      sessionId,
      botId,
      principalKind: 'bot',
      actsFor: 'owner'
    })
    for (const env of [
      mismatched.commandEnv,
      unscoped.commandEnv,
      { ...sealed.commandEnv, [AGENT_CAPABILITY_TOKEN_ENV]: unrelated }
    ]) {
      await expect(ask(env)).resolves.toMatchObject({ ok: true, result: null })
    }
    await expect(ask(sealed.commandEnv)).resolves.toMatchObject({
      ok: true,
      result: 'fixture/repo'
    })
    turn.observe('turn/completed', 'fixture-thread', 'fixture-turn')
    await expect(ask(sealed.commandEnv)).resolves.toMatchObject({ ok: true, result: null })
  } finally {
    turn.forget()
    botToolRelay.close()
    await server.stop()
    await rm(userDataPath, { recursive: true, force: true })
  }
})
