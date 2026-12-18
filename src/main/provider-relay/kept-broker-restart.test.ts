import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect, vi, afterEach } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import {
  AGENT_CAPABILITY_TOKEN_ENV as CAP,
  AGENT_RPC_ENDPOINT_ENV as ENDPOINT
} from '../../shared/security/agent-capability-env'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createStructuredMailboxPointerHost } from '../runtime/orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host'
import {
  offerMailToAnyAgent,
  offerRestoredMailOnlyToRunningAgent
} from '../runtime/orchestration/mailbox/structured-pointer/restored-mail-admission'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { readRuntimeMetadata } from '../runtime/rpc/server/runtime-metadata'
import { sendRequest } from '../runtime/rpc/server/runtime-rpc-test-harness'
import { BOT_ITEMS_METHODS } from '../runtime/rpc/methods/bots-items'
import * as writes from '../runtime/rpc/methods/bots-items-write-support'
import { inProcessWorker } from '../worker-threads/in-process-worker.test-fixture'
import { BotsDbWorkerClient } from '../bots/db-worker/bots-db-worker-client'
import { closeBotsDbStores, handleBotsDbRequest } from '../bots/db-worker/bots-db-worker-entry'
import { sessionCapabilityTokens } from '../security/session-capability-token'
import { restartProvider } from './restart-provider.test-fixture'
import {
  codexRelayKeepFor,
  codexKeptLaunchOutgrown
} from '../codex/app-server/codex-app-server-relay'
import { createQueuedMessageTestRig } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import {
  hostTestMessage,
  hostTestOperationId,
  HOST_TEST_SESSION as sessionId,
  HOST_TEST_THREAD as threadId
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { admitStructuredAgentSessionInput } from '../native-chat/agent-session-wire/delivery/structured-agent-session-input-admission'
import type { RelayedProviderChild } from './relayed-provider-child'

afterEach(() => vi.restoreAllMocks())

const bot = makeTestBot({ id: 'test-bot', chatSessionId: sessionId })
const actor = { kind: 'bot', botId: bot.id, chatId: sessionId } as const
const source = { kind: 'home', title: null } as const

/** Real socket admission, item handlers, close guards and SQLite. Supply the chat directory
 * and the authenticated writer normally resolved from a live desktop session. */
function itemServer(root: string) {
  const db = new BotsDbWorkerClient(inProcessWorker(handleBotsDbRequest).factory)
  const store = db.items(join(root, 'tasks.sqlite'))
  const runtime = new KnotportRuntimeService()
  vi.spyOn(runtime.botItems, 'store').mockReturnValue(store)
  vi.spyOn(runtime.botItems, 'changed').mockImplementation(() => {})
  vi.spyOn(runtime.botItems, 'sendOwedMail').mockResolvedValue()
  vi.spyOn(runtime.bots, 'list').mockReturnValue([bot])
  vi.spyOn(runtime.bots, 'assertEnabled').mockImplementation(() => {})
  vi.spyOn(writes, 'writerOf').mockImplementation((_, ctx) => {
    if (
      !ctx.agentBrokerChannel ||
      ctx.agentPrincipal?.sessionId !== sessionId ||
      ctx.agentPrincipal.botId !== bot.id ||
      ctx.agentPrincipal.actsFor !== 'owner'
    ) {
      throw new Error('Wrong session')
    }
    return { bot, actor, sessionId, source, actsForAccounts: null }
  })
  const id = vi.spyOn(runtime, 'getRuntimeId')
  const start = async (name: string) => {
    id.mockReturnValue(name)
    const server = new KnotportRuntimeRpcServer({
      runtime,
      methods: BOT_ITEMS_METHODS,
      userDataPath: root
    })
    await server.start()
    return server
  }
  return {
    store,
    start,
    dispose: () => {
      db.dispose()
      closeBotsDbStores()
    }
  }
}

async function launch(root: string) {
  vi.resetModules()
  const broker = await import('./provider-relay-broker-key')
  const { issueSessionCapabilityToken, verifySessionCapabilityToken } =
    await import('../security/session-capability-token')
  vi.spyOn(sessionCapabilityTokens, 'verify').mockImplementation(verifySessionCapabilityToken)
  const endpoint = readRuntimeMetadata(root)!.agentBrokerTransport!.endpoint
  const env = {
    [ENDPOINT]: endpoint,
    [CAP]: issueSessionCapabilityToken({
      principalKind: 'bot',
      botId: bot.id,
      sessionId,
      actsFor: 'owner'
    }).token
  }
  return { broker, env, key: broker.directBrokerToolsKey('none', env) }
}

const mailboxHandle = `knotport_session_id:${sessionId}`
function deliverReport(operationId: string) {
  return createStructuredMailboxPointerHost().send({
    operationId,
    sessionId,
    mailboxHandle,
    dispatchId: null,
    expectedRuntimeFence: 1,
    stillOwed: () => true,
    body: {
      ...hostTestMessage('Check the result'),
      from: {
        kind: 'agent',
        senders: [],
        orchestration: {
          message: 'mail-notice',
          mailbox: mailboxHandle,
          dispatchId: null,
          messages: [{ messageId: 'report', runId: 'run', from: 'worker' }]
        }
      }
    }
  })
}

it('leaves a stopped chat alone during recovery and accepts a later ordinary worker wake', async () => {
  const rig = await createQueuedMessageTestRig({ restartable: true })
  setStructuredAgentSessionHost(rig.host)
  try {
    await rig.host.close(sessionId, 'evict')
    expect(rig.host.agentRunning(sessionId)).toBe(false)
    const starts = rig.starts.mock.calls.length
    offerRestoredMailOnlyToRunningAgent(mailboxHandle)
    expect(await deliverReport(hostTestOperationId())).toEqual({ kind: 'refused' })
    expect(rig.starts).toHaveBeenCalledTimes(starts)
    offerMailToAnyAgent(mailboxHandle)
    rig.dispatch.mockImplementation(async () => ({
      state: 'accepted',
      providerIdentity: { provider: 'codex', threadId, turnId: 'wake', ordinal: 0 }
    }))
    expect(await deliverReport(hostTestOperationId())).toEqual({ kind: 'sent', state: 'accepted' })
    expect(rig.starts).toHaveBeenCalledTimes(starts + 1)
  } finally {
    offerMailToAnyAgent(mailboxHandle)
    setStructuredAgentSessionHost(null)
    await rig.dispose()
  }
})

it.skipIf(process.platform !== 'darwin' && process.platform !== 'linux').each([
  ['same', 'owner'],
  ['same', 'mail'],
  ['changed', 'owner'],
  ['changed', 'mail']
] as const)(
  'renews the first %s socket %s turn after two host restarts',
  async (socket, input) => {
    const root = mkdtempSync(join(tmpdir(), 'kp-restart-'))
    const fixture = itemServer(root)
    const provider = restartProvider(root, sessionId)
    let server: KnotportRuntimeRpcServer | undefined
    let rig: Awaited<ReturnType<typeof createQueuedMessageTestRig>> | undefined
    try {
      const item = await fixture.store.add(
        {
          ownerBotId: bot.id,
          chatId: sessionId,
          source,
          title: 'Check release',
          status: 'working',
          links: [],
          actsFor: [{ kind: 'owner' }]
        },
        actor
      )
      server = await fixture.start('base')
      const original = await launch(root)
      const oldId = await provider.spawn(original.env, original.key)
      await provider.attach('original')
      const connection = { close: async () => true }
      for (const restart of [1, 2]) {
        await provider.detach()
        await server.stop()
        server = await fixture.start(socket === 'same' ? 'base' : String(restart))
        const current = await launch(root)
        const attached = await provider.attach(`app-${restart}`)
        expect(attached.exit).toBeNull()
        expect(attached.launchNote).toBe(codexRelayKeepFor(original.key)?.note)
        expect(current.env[ENDPOINT] === original.env[ENDPOINT]).toBe(socket === 'same')
        expect(current.key === original.key).toBe(false)
        expect(sessionCapabilityTokens.verify(original.env[CAP])).toMatchObject({
          ok: false,
          reason: 'invalid_signature'
        })
        current.broker.trackDirectBroker(connection, sessionId, true, current.env)
        expect(current.broker.directBrokerRefresh(connection)).toBe('replace')
        if (restart === 1) {
          continue
        }

        // Retain the original relay and command environment through both host generations.
        // The provider adapter simulates a model issuing two commands in its first turn.
        const { broker } = current
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the replay check uses only these two relay fields.
        const child = {
          attachResult: attached,
          replayAcked: () => true
        } as unknown as RelayedProviderChild
        const check = codexKeptLaunchOutgrown(child, current.key)
        let freshId: string | undefined
        let resumed = false
        const call = (method: string, env: typeof current.env) =>
          sendRequest(env[ENDPOINT], {
            id: method,
            method,
            authToken: env[CAP],
            params: { item: item.uid }
          })
        expect(
          await call('bots.items.show', { ...original.env, [ENDPOINT]: current.env[ENDPOINT] })
        ).toMatchObject({
          ok: false,
          error: { message: expect.stringContaining('invalid_signature') }
        })
        rig = await createQueuedMessageTestRig({
          restartable: true,
          wrapAdapter: (adapter) => ({
            ...adapter,
            acquire: async (request) => {
              const result = await adapter.acquire(request)
              if (resumed) {
                freshId = await provider.spawn(current.env, current.key)
                await provider.attach('fresh')
                broker.trackDirectBroker(connection, sessionId, false, current.env)
              }
              resumed = true
              return result
            },
            closeSession: async () => provider.close(),
            brokerRefresh: () => broker.directBrokerRefresh(connection),
            keptLaunchOutgrown: (_, outdated, owes) =>
              broker.brokerLaunchOutgrown(connection, outdated, owes, freshId ? undefined : check),
            dispatch: async (message) => {
              await admitStructuredAgentSessionInput(message.admitFreshInput, () => {
                provider.turn(item.uid)
              })
              await vi.waitFor(() => expect(provider.replies).toHaveLength(1), { timeout: 5000 })
              return {
                state: 'accepted',
                providerIdentity: { provider: 'codex', threadId, turnId: 'reply', ordinal: 0 }
              }
            }
          })
        })
        let operationId: string
        if (input === 'mail') {
          operationId = hostTestOperationId()
          setStructuredAgentSessionHost(rig.host)
          expect(rig.host.agentRunning(sessionId)).toBe(true)
          offerRestoredMailOnlyToRunningAgent(mailboxHandle)
          try {
            expect(await deliverReport(operationId)).toMatchObject({
              kind: 'sent',
              state: 'accepted'
            })
          } finally {
            offerMailToAnyAgent(mailboxHandle)
          }
        } else {
          const sent = rig.send('Check the result')
          expect(await sent.result).toMatchObject({ ok: true })
          operationId = sent.id
        }
        await vi.waitFor(
          async () => expect((await rig?.submission(operationId))?.dispatchState).toBe('accepted'),
          { timeout: 10000 }
        )
        expect(rig.starts).toHaveBeenCalledTimes(2)
        expect(freshId).toBeDefined()
        expect(freshId).not.toBe(oldId)
        expect(provider.writes).toEqual([freshId])
        expect(provider.replies).toEqual([{ before: 'working', after: 'done' }])
        const page = await fixture.store.list({
          botId: bot.id,
          statuses: ['working', 'done'],
          limit: 10
        })
        expect(page.counts).toEqual({ done: 1 })
        expect(page.items[0]?.closedAt).toEqual(expect.any(Number))
      }
    } finally {
      setStructuredAgentSessionHost(null)
      await rig?.dispose()
      await provider.dispose()
      await server?.stop()
      fixture.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  },
  30000
)
