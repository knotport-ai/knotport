// The owner's phone beside a goal journey: it reads the Superagent's chat through the real gateway, from
// a journal the host really wrote, and answers through the same RPC methods a paired phone reaches.

// First: it stands in for the host's edges before anything here loads them.
import { on, openJourney, type Journey } from '../../bots/goals/goal-journey.test-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { expect, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalPlainStatusItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type * as ChatStatusLine from '../../bots/bot-chat-status-line'
import { SUPERAGENT } from '../../bots/goals/goal-rollup-journey.test-fixture'
import { resolveStructuredAgentSessionForkIntent } from '../../native-chat/agent-session-wire/acquisition/structured-agent-session-fork-intent'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  HOST_TEST_LOCATION,
  HOST_TEST_THREAD,
  hostTestAttachParams,
  hostTestOperationId
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import type { GatewayThreadRequest } from '../../../shared/gateway/gateway-network-v1'
import { RpcDispatcher } from '../rpc/dispatcher'
import { BOT_GOAL_METHODS } from '../rpc/methods/bots-goals'
import { toAuthenticatedDevice } from '../rpc/server/pairing/device-principal'
import { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import { gatewayNetworkFor } from './gateway-network-binding'
import { GatewayShadow } from './gateway-shadow'
import { GatewayShadowStore } from './gateway-shadow-store'
import type { GatewayThread } from './gateway-thread-reader'
import type { GatewayThreadMessage } from './gateway-visible-thread'

const gateway = vi.hoisted((): { shadow: unknown } => ({ shadow: undefined }))
vi.mock('./gateway-shadow-runtime', async (original) => ({
  ...(await original<object>()),
  getGatewayShadow: () => gateway.shadow,
  getGatewayCommandAuthority: () => ({})
}))

export const HOME = `home-${SUPERAGENT}`
const folderOf = (botId: string): string => `folder-${botId}`

type Answer = {
  ok: boolean
  result?: unknown
  error?: { code: string; message: string; data?: unknown }
}
export type PhoneCall = { method: string; params: Record<string, unknown>; answer: Answer }
export type PhoneRecord = { cards: GatewayThreadMessage[]; calls: PhoneCall[] }

const nothing = () => null

/** The same words with ids, tokens and times that are the same in every run and time zone. */
function stable<T>(value: T): T {
  const seen = new Map<string, number>()
  const numbered = (found: string): number => {
    seen.set(found, seen.get(found) ?? seen.size + 1)
    return seen.get(found)!
  }
  const shift = 1_800_000_000_000 - on(1, 8)
  return JSON.parse(
    JSON.stringify(value)
      .replace(
        /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
        (id) => `00000000-0000-4000-8000-${String(numbered(id)).padStart(12, '0')}`
      )
      .replace(/(?<=")[0-9a-f]{64}:[0-9a-f]{16}(?=")/g, (key) => `key-${numbered(key)}`)
      .replace(/(?<=")[0-9a-f]{32}(?=")/g, (token) => String(numbered(token)).padStart(32, '0'))
      .replace(/(?<=:)\d{13}(?=[,}])/g, (time) => String(Number(time) + shift))
  )
}

const threadOf = (sessionId: string): string =>
  sessionId === HOME ? HOST_TEST_THREAD : `thread-of-${sessionId}`

/** A finished turn that says one thing; its reply is what a fork copies through. */
async function repliesIn(
  journal: ReturnType<QueuedMessageTestRig['journal']>,
  threadId: string,
  id: string
): Promise<string> {
  const at = { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  const ask = await journal.appendItem(
    { provider: 'knotport', clientMessageId: `ask-${id}` },
    { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'What is waiting?' }] },
    at
  )
  const provider = { provider: 'codex', threadId, turnId: id } as const
  const turn = await journal.appendItem(
    { ...provider, ordinal: 0 },
    { kind: 'turn', turnId: id, state: 'completed', outcome: 'success', userItemId: ask.itemId },
    at
  )
  const reply = await journal.appendItem(
    { ...provider, ordinal: 1 },
    { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'See the card.' }] },
    { fence: 1, turnScope: { kind: 'turn', turnItemId: turn.itemId } }
  )
  return reply.itemId
}

export async function openPhoneJourney(bots: Bot[]) {
  // Each bot has a workspace of its own, which tells whose chat a chat is.
  bots.forEach((bot) => Object.assign(bot, { folderWorkspaceId: folderOf(bot.id) }))
  const journey: Journey = openJourney(bots)
  const { runtime } = journey
  const root = mkdtempSync(join(tmpdir(), 'gateway-goal-journey-'))
  const location = (botId: string) => ({
    ...HOST_TEST_LOCATION,
    workspaceId: `folder:${folderOf(botId)}`
  })
  const chat = await createQueuedMessageTestRig({
    sessionId: HOME,
    location: location(SUPERAGENT),
    // What a fork needs: a folder to run in, and an agent that opens the conversation it copied.
    hostDeps: { resolveWorkspacePath: async () => root },
    rewind: async () => ({ ok: true }),
    restartable: true
  })
  setStructuredAgentSessionHost(chat.host)
  Object.assign(runtime, {
    ensureStructuredAgentSessionHost: async () => {},
    getRuntimeId: () => 'runtime',
    getConnectorCloud: () => ({ signedInAccount: () => 'owner' }),
    readMachineName: () => 'Fixture Mac'
  })
  const belongsToOwner = (chatId: string): void =>
    runtime
      .getOrchestrationDb()
      .recordBotConversationActsFor(chatId, { actsFor: [...OWNER_ACTS_FOR] })
  belongsToOwner(HOME)

  const shadow = new GatewayShadow(
    new GatewayShadowStore(join(root, 'projection.sqlite')),
    {
      orchestration: nothing,
      structuredPrompts: nothing,
      sharedBotApprovals: nothing,
      botItems: nothing,
      botChats: nothing
    },
    () => {}
  )
  gateway.shadow = shadow
  const registry = new DeviceRegistry(root)
  const host = nacl.box.keyPair()
  const phoneKey = nacl.sign.keyPair()
  const { deviceId } = registry.forkDeviceKey(
    registry.addDevice('Fixture code', 'mobile').deviceId,
    Buffer.from(phoneKey.publicKey).toString('base64'),
    'Phone'
  )
  registry.updateLastSeen(deviceId)
  const service = gatewayNetworkFor({
    runtime,
    registry,
    keypair: { ...host, publicKeyB64: Buffer.from(host.publicKey).toString('base64') }
  })
  await service.admin('gateway.admin.grant', { schemaVersion: 1, deviceId })
  const connection = {
    device: toAuthenticatedDevice(registry.getDevice(deviceId)!),
    browser: false,
    signal: new AbortController().signal
  }

  const { writeOnceInChat } = await vi.importActual<typeof ChatStatusLine>(
    '../../bots/bot-chat-status-line'
  )
  /** Writes a line into a chat's journal as the host does. */
  const writes = async (chatId: string, body: AgentJournalPlainStatusItem, id: string) =>
    expect(await writeOnceInChat(chatId, body, id)).toBe(true)
  let written = 0
  /** The Superagent's chat as its phone reads it, with every card written so far. */
  const thread = async (
    asks: Omit<Partial<GatewayThreadRequest>, 'schemaVersion' | 'conversationId'> = {
      goalCardsVersion: 1
    },
    conversationId = HOME
  ): Promise<GatewayThread> => {
    const cards = journey.cards()
    for (const { sessionId, body, messageId } of cards.slice(written)) {
      if (sessionId === HOME && messageId) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the host wrote this body as a status line.
        await writes(HOME, body as unknown as AgentJournalPlainStatusItem, messageId)
      }
    }
    written = cards.length
    const params = { schemaVersion: 1, conversationId, limit: 40, ...asks }
    // As it arrives: what is undefined is not there.
    return JSON.parse(
      JSON.stringify(await service.phone('gateway.thread', params, connection, () => {}))
    )
  }

  const cards = async (): Promise<GatewayThreadMessage[]> =>
    (await thread()).messages.filter(({ kind }) => kind === 'goal_rollup' || kind === 'goal_plan')

  const calls: PhoneCall[] = []
  const dispatcher = new RpcDispatcher({ runtime, methods: BOT_GOAL_METHODS })
  /** What a phone is answered, refused by the same list of methods as any other. */
  const ask = async (method: string, params: Record<string, unknown>): Promise<Answer> => {
    const response = await dispatcher.dispatch(
      { id: 'phone', authToken: 'fixture', method, params },
      { clientKind: 'mobile', callerScope: { kind: 'mobile' }, pairedDeviceId: deviceId }
    )
    await journey.settle()
    const {
      id: _id,
      _meta,
      ...answer
    }: Answer & { id: string; _meta?: unknown } = JSON.parse(JSON.stringify(response))
    calls.push({ method, params, answer })
    return answer
  }

  return {
    journey,
    thread,
    ask,
    /** The goal cards of that chat, oldest first. */
    cards,
    /** All of it for a phone's own tests: the cards it was sent, what it asked, and the answers. */
    recorded: async (): Promise<PhoneRecord> => stable({ cards: await cards(), calls }),
    writes,
    /** The host that holds the chats, to send, clear or rewind as the owner does. */
    chat,
    /** What a chat's host writes its entries with. */
    journal: chat.journal,
    belongsToOwner,
    /** Opens a chat in this bot's workspace. */
    opens: async (sessionId: string, botId: string): Promise<void> => {
      const attached = await chat.host.attach(
        QUEUED_RIG_CALLER,
        hostTestAttachParams(null, {
          envelope: {
            sessionId,
            clientOperationId: hostTestOperationId(),
            expectedRuntimeFence: null,
            payloadFingerprint: ''
          },
          location: location(botId),
          providerHandle: { kind: 'codex', threadId: threadOf(sessionId) }
        })
      )
      expect(attached).toMatchObject({ ok: true })
    },
    /** Forks a chat of the Superagent's through a reply it gives now, as its owner does on that reply. */
    forks: async (sessionId: string, child: string): Promise<void> => {
      const { host, store } = chat
      const reply = await repliesIn(chat.journal(sessionId), threadOf(sessionId), `before-${child}`)
      host.deps.adapter.copyConversation = async () => ({
        sessionId: threadOf(child),
        filePath: join(root, child)
      })
      const intent = await resolveStructuredAgentSessionForkIntent({
        host,
        agent: 'codex',
        location: location(SUPERAGENT),
        forkFrom: { sessionId, throughItemId: reply },
        envelope: { sessionId: child, clientOperationId: hostTestOperationId() }
      })
      const attached = await host.attach(
        QUEUED_RIG_CALLER,
        hostTestAttachParams(null, { ...intent, providerHandle: undefined })
      )
      expect(attached).toMatchObject({ ok: true })
      expect(store.getRecord(child)?.forkedFrom).toMatchObject({ sessionId, itemId: reply })
      belongsToOwner(child)
    },
    /** The ids of a chat's status lines, as its journal has them. */
    linesIn: async (sessionId: string): Promise<string[]> => {
      const read = await chat.host.history({ sessionId, direction: 'tail' })
      return read.ok
        ? read.page.items.flatMap(({ itemId, body }) => (body.kind === 'status' ? [itemId] : []))
        : []
    },
    revoke: () => service.admin('gateway.admin.revoke', { schemaVersion: 1, deviceId }),
    close: async (): Promise<void> => {
      setStructuredAgentSessionHost(null)
      shadow.stop()
      await journey.settle()
      await chat.dispose()
      journey.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
}

export type PhoneJourney = Awaited<ReturnType<typeof openPhoneJourney>>
