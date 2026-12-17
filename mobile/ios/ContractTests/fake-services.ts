import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import nacl from 'tweetnacl'
import { WebSocket, WebSocketServer } from 'ws'
import { DesktopMobileE2EEV2Session } from '../../../src/main/runtime/rpc/mobile/e2ee/mobile-e2ee-v2-desktop-session'
import { PairingOfferSchema } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { RegisterDeviceKeyParamsSchema } from '../../../src/shared/remote-runtime/pairing/device-key-registration-contract'
import { classifyE2EEAuth } from '../../../src/main/runtime/rpc/mobile/e2ee/mobile-e2ee-auth-validation'
import { GatewayEventSchema, GatewaySnapshotSchema, GatewayCommandSchema, type GatewayRecord } from '../../../src/shared/gateway/gateway-v1'
import { GatewayAccountDirectorySchema, GatewayAccountQueueReceiptSchema, GatewayAccountReachabilitySchema } from '../../../src/shared/gateway/gateway-account-v1'
import {
  GatewayHeldEnvelopeSchema, GatewayGrantSchema, GatewayProbeSchema, GatewayReadRequestSchema,
  GatewayEventsRequestSchema, GatewaySubmitRequestSchema, GatewayNetworkReceiptSchema,
  GatewayThreadRequestSchema, GatewayThreadsRequestSchema, GatewaySettleRequestSchema
} from '../../../src/shared/gateway/gateway-network-v1'
import { openGatewayHeldCommand } from '../../../src/shared/gateway/gateway-held-seal'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../src/shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { verifyDeviceProof } from '../../../src/shared/remote-runtime/pairing/device-key-proof'

const port = Number(process.env.KNOTPORT_TEST_PORT ?? 18732)
const origin = `http://127.0.0.1:${port}`
const account = { accountId: 'example-owner', knotportId: 'sample-owner', displayName: 'Test Owner' }
const accountDevice = 'example-account-iphone'
const pairedDevice = 'example-paired-iphone'
const token = 'synthetic-account-session'
const pairingToken = 'synthetic-pairing-offer'
const chatClients = new Set<WebSocket>()
const accountEvents: Array<Record<string, unknown>> = []
let chatConnections = 0
const operations = new Map<string, ReturnType<typeof createMessage>>()
const queue = new Map<string, {
  id: string
  command: ReturnType<typeof GatewayHeldEnvelopeSchema.parse>
  disposition?: 'cancelled' | 'completed'
  begun: boolean
}>()
const phoneKeys = new Map<string, string>()
const now = () => new Date().toISOString()
const people = [
  { accountId: 'example-riley', knotportId: 'riley', displayName: 'Riley Harper' },
  { accountId: 'example-jordan', knotportId: 'jordan', displayName: 'Jordan Miles' }
]
const bot = {
  bot_id: 'example-super', owner_account_id: account.accountId, display_name: 'Super',
  agent_kind: 'bot', access_scope: 'owner', is_default_agent: true, host_online: true,
  updated_at: now()
}
const member = (person: typeof account, role = 'member') => ({
  account_id: person.accountId, display_name: person.displayName, role,
  membership_state: 'active', version: 1, last_delivered_sequence: 0,
  last_read_sequence: 0, read_outbox_sequence: 0, joined_at: now()
})
type Conversation = ReturnType<typeof conversation>
function conversation(kind: 'direct' | 'group', title?: string) {
  return {
    id: randomUUID(), kind, version: 1, created_by_account_id: account.accountId,
    origin: 'native', group_title: title, latest_message_sequence: 0, created_at: now(),
    updated_at: now(), members: [member(account, 'owner'), ...people.map((person) => member(person))],
    bot_members: []
  }
}
const direct = conversation('direct')
direct.members.splice(2)
const group = conversation('group', 'Release Planning')
const conversations = new Map([direct, group].map((value) => [value.id, value]))
const messages: ReturnType<typeof createMessage>[] = []

function createMessage(chat: Conversation, body: string, sender: string, op?: string) {
  chat.updated_at = now()
  const message = {
    id: randomUUID(), conversation_id: chat.id, conversation_sequence: ++chat.latest_message_sequence,
    client_message_id: op, sender_account_id: sender, sender_kind: 'person', kind: 'text',
    body, body_format: 'plain', version: 1, created_at: now(), mentions: []
  }
  return message
}
for (const [chat, body, sender] of [
  [direct, 'Earlier account chat history', people[0].accountId],
  [direct, 'The handoff is ready whenever you are.', people[0].accountId],
  [group, 'I added the final checklist.', people[1].accountId]
] as const) messages.push(createMessage(chat, body, sender))

function accountEvent(type: string, payload: Record<string, unknown>, conversationId?: string) {
  const event = {
    stream_seq: accountEvents.length + 1, event_id: randomUUID(), protocol_version: 2,
    type, critical: true, conversation_id: conversationId, occurred_at: now(), payload
  }
  accountEvents.push(event)
  for (const client of chatClients) {
    client.send(JSON.stringify({ type: 'event', stream_seq: event.stream_seq, event }))
  }
}

type Gateway = ReturnType<typeof gateway>
function gateway(id: string, name: string, taskTitle: string) {
  const encryption = nacl.box.keyPair()
  const signing = nacl.sign.keyPair()
  const task = {
    kind: 'task' as const, revision: 1,
    task: { id: name === 'Cedar Mac' ? 'checklist' : 'notes', title: taskTitle, status: 'running' as const, conversationId: randomUUID(),
      createdAt: Date.now(), botId: bot.bot_id }
  }
  const attention: GatewayRecord = {
    kind: 'attention', revision: 1, attentionEventId: randomUUID(),
    attention: { kind: 'decision', id: 'approval', taskId: task.task.id,
      summary: 'Approve the release checklist', occurredAt: Date.now(), status: 'open',
      sourceRevision: 'checklist-v1', decisionType: 'approval',
      target: { kind: 'structured', sessionId: task.task.conversationId, itemId: 'checklist' },
      choices: [{ id: 'approve', label: 'Approve release' }, { id: 'hold', label: 'Hold release' }]
    }
  }
  return {
    id, name, encryption, signing, grantId: randomUUID(), reachable: true, snapshotCount: 0, subscriptions: 0,
    events: [] as Array<Record<string, unknown>>, records: [task, ...(name === 'Cedar Mac' ? [attention] : [{
      kind: 'attention', revision: 3, attentionEventId: randomUUID(),
      attention: { kind: 'decision', id: 'format', taskId: task.task.id,
        summary: 'Choose a format for the notes', occurredAt: Date.now(), status: 'open',
        sourceRevision: 'notes-v3', decisionType: 'question',
        target: { kind: 'structured', sessionId: task.task.conversationId, itemId: 'notes' },
        questions: [
          { id: 'format', summary: 'Format', choices: [{ id: 'brief', label: 'Brief' }], multiSelect: false, freeText: false },
          { id: 'scope', summary: 'Include', choices: [{ id: 'tests', label: 'Tests' }, { id: 'fixes', label: 'Fixes' }], multiSelect: true, freeText: true }
        ]
      }
    }, ...[0, 1].map((line) => ({
      kind: 'attention', revision: line + 4, attentionEventId: randomUUID(),
      attention: { kind: 'decision', id: 'bot-item-attention:notes:7:line:' + line, taskId: task.task.id,
        summary: ['Which branch?', 'Who reviews the notes?'][line], occurredAt: Date.now(), status: 'open',
        sourceRevision: 'ask-7-line-' + line, decisionType: 'needsYou',
        target: { kind: 'botItem', botId: bot.bot_id, itemUid: 'notes', questionId: 'event-7', questionLine: line } }
    }))])] as GatewayRecord[], conversationId: task.task.conversationId, taskTitle,
    transcript: [{ id: randomUUID(), role: 'assistant', text: 'The first draft is ready.', at: Date.now() }],
    formerState: 'asking' as 'asking' | 'kept' | 'removed',
    receipts: new Map<string, object>(), sockets: new Set<WebSocket>(),
    streams: new Set<(frame: object) => void>()
  }
}
const mac = gateway('2b440d66-03ad-4f60-b7c2-7bde29531ae0', 'Cedar Mac', 'Prepare release checklist')
const studio = gateway('154df2ee-a240-474c-907e-c80818e4037b', 'Studio Mac', 'Summarize test notes')
const gateways = [mac, studio]
const publicEncryptionKey = (gw: Gateway) => Buffer.from(gw.encryption.publicKey).toString('base64')
const publicAlertKey = (gw: Gateway) => Buffer.from(gw.signing.publicKey).toString('base64')
const cursor = (gw: Gateway) => ({ schemaVersion: 1, sourceGatewayId: gw.id, sequence: gw.events.length })
const endpoint = (gw: Gateway) => `ws://127.0.0.1:${port}/gateway/${gw.id}`
const probe = (gw: Gateway) => GatewayProbeSchema.parse({
  directEndpoints: [endpoint(gw)], cloudGateway: null,
  formerGateways: gw === mac ? [{ gatewayId: 'a29aa228-ab55-4559-aac5-ae05eb7007fe', label: 'Old route', state: gw.formerState }] : [],
  schemaVersion: 1, gatewayId: gw.id, displayName: gw.name, gatewayKind: 'mac',
  authorityEpoch: 1, leaseExpiresAt: Date.now() + 45_000, grantId: gw.grantId,
  encryptionKey: publicEncryptionKey(gw), alertSigningKey: publicAlertKey(gw)
})
const offer = (gw: Gateway) => Buffer.from(JSON.stringify(PairingOfferSchema.parse({
  v: 2, scope: 'mobile', endpoint: endpoint(gw), addresses: [endpoint(gw)],
  deviceToken: pairingToken, publicKeyB64: publicEncryptionKey(gw)
}))).toString('base64url')

function project(gw: Gateway, change: object) {
  const event = { ...cursor(gw), sequence: gw.events.length + 1, eventId: randomUUID(), authorityEpoch: 1, change }
  gw.events.push(GatewayEventSchema.parse(event))
  for (const emit of gw.streams) emit({ type: 'event', event })
  return event.eventId
}

function applyCommand(gw: Gateway, command: Record<string, unknown>) {
  GatewayCommandSchema.parse(command)
  assert.equal(command.targetGatewayId, gw.id)
  assert.equal(command.authorityEpoch, 1)
  const operation = String(command.clientOperationKey)
  const prior = gw.receipts.get(operation)
  if (prior) return prior
  const actor = { accountId: account.accountId, deviceId: pairedDevice, deviceLabel: 'iPhone' }
  let resourceId = randomUUID()
  if (command.type === 'answerDecision') {
    const record = gw.records.find((value) => 'attention' in value && value.attention?.id === command.attentionId)
    assert(record?.kind === 'attention' && record.attention.kind === 'decision')
    assert.equal(command.expectedRevision, record.revision)
    if (record.attention.questions) {
      assert.deepEqual(command.answer, { kind: 'questions', answers: [
        { questionId: 'format', values: ['brief'] }, { questionId: 'scope', values: ['fixes', 'tests'] }
      ] })
    }
    if (record.attention.target?.kind === 'botItem') {
      assert.equal(record.attention.target.questionLine, 1)
      assert.deepEqual(command.answer, { kind: 'text', text: 'Riley' })
    }
    resourceId = record.attention.id
    record.revision++
    Object.assign(record.attention, { status: 'resolved', recordedResolution: { actor, answer: command.answer } })
    project(gw, { type: 'upsert', record })
  } else if (command.type === 'messageBot') {
    assert.equal(command.botId, bot.bot_id)
    assert.equal(command.conversationId, gw.conversationId)
    assert.equal(command.botTurnEpoch, 'epoch-7')
    assert.equal(command.steerIntoTurnItemId, 'active-turn')
    resourceId = gw.conversationId
    gw.transcript.push({ id: randomUUID(), role: 'user', text: String(command.text), at: Date.now() })
  } else if (command.type === 'startTask') {
    assert.equal(command.instruction, 'Prepare the release summary')
    assert.equal(command.botId, bot.bot_id)
    resourceId = 'release-summary'
    const record: GatewayRecord = {
      kind: 'task', revision: 1,
      task: { id: resourceId, title: String(command.instruction), status: 'running', createdAt: Date.now(), botId: bot.bot_id }
    }
    gw.records.push(record)
    project(gw, { type: 'upsert', record })
  }
  const eventId = project(gw, { type: 'commandApplied', clientOperationKey: operation, command: command.type, resourceId, actor })
  const result = {
    schemaVersion: 1, clientOperationKey: operation, targetGatewayId: gw.id, authorityEpoch: 1,
    expiresAt: command.expiresAt, actor, status: 'applied', eventId, resourceId
  }
  GatewayNetworkReceiptSchema.parse(result)
  gw.receipts.set(operation, result)
  project(gw, { type: 'commandReceipt', clientOperationKey: operation, deviceId: pairedDevice,
    status: 'applied', appliedEventId: eventId, resourceId })
  return result
}

function release(gw: Gateway, item: (typeof queue extends Map<string, infer V> ? V : never)) {
  if (item.disposition || item.command.gatewayId !== gw.id) return
  item.begun = true
  const opened = openGatewayHeldCommand(
    NODE_PAIRED_E2EE_PRIMITIVES,
    { secretKey: gw.encryption.secretKey, publicKeyB64: publicEncryptionKey(gw) },
    item.command, phoneKeys.get(gw.id) ?? ''
  )
  assert(opened, 'Held envelope did not authenticate using the real gateway opener')
  assert.equal(opened.deviceId, pairedDevice)
  assert.equal(opened.grantId, gw.grantId)
  applyCommand(gw, opened.command)
  item.disposition = 'completed'
}

function reply(res: ServerResponse, body?: unknown, status = 200) {
  res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' })
  res.end(body === undefined ? undefined : JSON.stringify(body))
}

async function read(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

function queueReceipt(item: NonNullable<ReturnType<typeof queue.get>>) {
  const receipt = GatewayAccountQueueReceiptSchema.parse({
    envelopeId: item.id, expiresAt: item.command.expiresAt, held: item.disposition === undefined
  })
  return { ...receipt, begun: item.begun, disposition: item.disposition }
}

async function http(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', origin)
  const path = url.pathname
  const method = req.method
  if (path === '/test/pairing') return reply(res, gateways.map(offer))
  if (path === '/test/state') return reply(res, {
    sent: operations.size, queued: queue.size, cancelled: [...queue.values()].filter((item) => item.disposition === 'cancelled').length,
    begun: [...queue.values()].filter((item) => item.begun).length,
    subscriptions: gateways.map((gw) => gw.subscriptions), streams: gateways.map((gw) => gw.streams.size), snapshots: gateways.map((gw) => gw.snapshotCount), applied: gateways.map((gw) => gw.receipts.size),
    read: direct.members[0].last_read_sequence, chatConnections,
  })
  if (path === '/test/mac-offline') {
    mac.reachable = false
    for (const ws of mac.sockets) ws.close()
    accountEvent('gateway.reachability.changed', GatewayAccountReachabilitySchema.parse({ gatewayId: mac.id, reachable: false, routeId: null, lastSeenAt: Date.now(), revoked: false }))
    return reply(res, {})
  }
  if (path === '/test/mac-online') {
    mac.reachable = true
    for (const item of queue.values()) release(mac, item)
    accountEvent('gateway.reachability.changed', GatewayAccountReachabilitySchema.parse({ gatewayId: mac.id, reachable: true, routeId: mac.id, lastSeenAt: Date.now(), revoked: false }))
    return reply(res, {})
  }
  if (path === '/test/reset') {
    for (const emit of mac.streams) emit({ type: 'reset', reason: 'historyGap', cursor: cursor(mac) })
    return reply(res, {})
  }
  if (path === '/test/gap') {
    for (const emit of mac.streams) emit({ type: 'event', event: GatewayEventSchema.parse({
      ...cursor(mac), sequence: mac.events.length + 2, authorityEpoch: 1, eventId: randomUUID(),
      change: { type: 'remove', kind: 'task', id: 'nonexistent' }
    }) })
    return reply(res, {})
  }
  if (path === '/test/incoming') {
    for (const ws of chatClients) ws.close()
    chatClients.clear()
    const message = createMessage(group, 'The Mac is offline and chat still works.', people[1].accountId)
    messages.push(message)
    accountEvent('message.created', { message, conversation: group }, group.id)
    return reply(res, {})
  }
  if (path === '/v1/cloud/auth/login' && method === 'POST') {
    const body = await read(req)
    assert.equal(body.email, 'owner@example.invalid')
    assert.equal(body.device.displayName, 'iPhone')
    assert.equal(body.device.keyAlgorithm, 'p256')
    assert(body.device.publicKey)
    return reply(res, { account, session: {
      token, deviceId: accountDevice, expiresAt: new Date(Date.now() + 3_600_000).toISOString()
    } })
  }
  if (req.headers.authorization !== `Bearer ${token}`) return reply(res, {}, 401)
  if (path === '/v1/cloud/contacts') return reply(res, { contacts: people })
  if (path === '/v1/cloud/contacts/requests') return reply(res, { requests: [] })
  if (path === '/v1/cloud/bots') return reply(res, { bots: [bot] })
  if (path === '/v1/cloud/account/gateway-routes') {
    assert.equal(method, 'GET')
    return reply(res, [{ hostId: mac.id, hostLabel: mac.name, route: null }])
  }
  if (path === '/v1/cloud/phone/gateways') return reply(res, GatewayAccountDirectorySchema.parse([mac].map((gw) => ({
    gatewayId: gw.id, publicKey: publicAlertKey(gw), displayLabel: gw.name, reachable: gw.reachable,
    routeId: gw.reachable ? gw.id : null, lastSeenAt: Date.now(),
    leaseUntil: gw.reachable ? Date.now() + 45_000 : null, installationKind: 'mac',
    reachableTransports: gw.reachable ? ['direct'] : []
  }))))
  if (path === '/v1/cloud/phone/envelopes' && method === 'POST') {
    const command = GatewayHeldEnvelopeSchema.parse(await read(req))
    const original = [...queue.values()].find((entry) => entry.command.dedupId === command.dedupId)
    if (original) {
      assert.deepEqual(command, original.command, 'Retry changed the held envelope')
      return reply(res, queueReceipt(original))
    }
    const item = { id: randomUUID(), command, begun: false }
    assert.equal(command.deviceId, pairedDevice)
    queue.set(item.id, item)
    return reply(res, queueReceipt(item))
  }
  if (path.startsWith('/v1/cloud/phone/envelopes/')) {
    const entry = queue.get(path.split('/').at(-1) ?? '')
    if (!entry) return reply(res, {}, 404)
    if (method === 'GET') return reply(res, queueReceipt(entry))
    assert.equal(method, 'DELETE')
    if (entry.begun) return reply(res, { error: { code: 'envelope_begun', message: 'Gateway began processing' } }, 409)
    entry.disposition = 'cancelled'
    return reply(res, undefined, 204)
  }
  if (path === '/v2/chat/realtime/ticket') return reply(res, { ticket: 'synthetic-ticket', device_id: accountDevice, expires_at: now() })
  const chatState = () => ({ protocol_version: 2, next_cursor: String(accountEvents.length), last_stream_seq: accountEvents.length, server_time: now() })
  if (path === '/v2/chat/conversations' && method === 'GET') return reply(res, {
    ...chatState(), conversations: [...conversations.values()],
    latest_messages: [...conversations.keys()].flatMap((id) => messages.filter((item) => item.conversation_id === id).slice(-1))
  })
  if (path === '/v2/chat/conversations' && method === 'POST') {
    const body = await read(req)
    if (body.kind === 'direct') return reply(res, { conversation: direct })
    assert.equal(body.kind, 'group')
    const created = conversation('group', body.group_title)
    conversations.set(created.id, created)
    accountEvent('conversation.created', { conversation: created }, created.id)
    return reply(res, { conversation: created }, 201)
  }
  if (path === '/v2/chat/sync') return reply(res, {
    ...chatState(), events: accountEvents.slice(Number(url.searchParams.get('cursor') ?? 0)), has_more: false
  })
  const detail = /^\/v2\/chat\/conversations\/([^/]+)\/(messages|read)$/.exec(path)
  if (detail) {
    const chat = conversations.get(detail[1])
    assert(chat)
    if (detail[2] === 'read') {
      const input = await read(req)
      chat.members[0].last_read_sequence = input.sequence
      const event = { conversation_id: chat.id, ...chat.members[0] }
      accountEvent('read_cursor.updated', { cursor: event }, chat.id)
      return reply(res, { cursor: event })
    }
    if (method === 'GET') return reply(res, {
      messages: messages.filter((item) => item.conversation_id === chat.id), has_more: false, next_before_sequence: null
    })
    const input = await read(req)
    const prior = operations.get(input.client_message_id)
    if (prior) return reply(res, { message: prior })
    const message = createMessage(chat, input.body, account.accountId, input.client_message_id)
    operations.set(input.client_message_id, message)
    messages.push(message)
    accountEvent('message.created', { message, conversation: chat }, chat.id)
    return reply(res, { message }, 201)
  }
  return reply(res, { error: { code: 'missing_route', message: 'Unknown synthetic route' } }, 404)
}
const server = createServer((request, response) => {
  void http(request, response).catch((error: unknown) => {
    console.error(error)
    reply(response, { error: { code: 'fake_failed', message: 'Fixture verification failed' } }, 500)
  })
})
const websocket = new WebSocketServer({ noServer: true })
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url ?? '/', origin)
  const gw = gateways.find((value) => url.pathname === `/gateway/${value.id}`)
  const chat = url.pathname === '/v2/chat/realtime' && url.searchParams.get('ticket') === 'synthetic-ticket'
  const wake = url.pathname === '/v1/cloud/ws'
  if ((!gw && !chat && !wake) || (gw && !gw.reachable)) { socket.destroy(); return }
  websocket.handleUpgrade(request, socket, head, (client) => {
    if (gw) connectGateway(gw, client)
    else if (chat) {
      chatConnections++
      chatClients.add(client)
      client.on('close', () => chatClients.delete(client))
      client.on('message', (data) => {
        const frame = JSON.parse(data.toString())
        if (frame.type === 'connect') {
          assert.equal(frame.device_id, accountDevice)
          client.send(JSON.stringify({ type: 'ready' }))
        }
      })
    }
  })
})

function connectGateway(gw: Gateway, ws: WebSocket) {
  gw.sockets.add(ws)
  let session: DesktopMobileE2EEV2Session | null
  let authenticated = false
  let keyed = false
  let stream: ((frame: object) => void) | undefined
  const send = (frame: object) => ws.send(session!.sealText(JSON.stringify(frame)))
  const lease = setInterval(() => stream?.({ type: 'lease', probe: probe(gw) }), 12_000)
  ws.on('close', () => {
    clearInterval(lease)
    gw.sockets.delete(ws)
    if (stream) gw.streams.delete(stream)
  })
  ws.on('message', (data) => {
    try {
      if (!session) {
        session = DesktopMobileE2EEV2Session.create({
          hello: JSON.parse(data.toString()), serverSecretKey: gw.encryption.secretKey,
          expectedContext: { transport: 'direct' }
        })
        assert(session, 'Invalid E2EE hello')
        ws.send(JSON.stringify(session.ready))
        return
      }
      const plain = session.openText(data.toString())
      assert(plain, 'Invalid E2EE frame')
      const input = JSON.parse(plain)
      const proof = (purpose: 'auth' | 'register', key: string) => verifyDeviceProof({
        purpose, devicePublicKeyB64: key, deviceProofB64: input.deviceProofB64 ?? input.params?.deviceProofB64,
        transcriptHashB64: session!.transcriptHashB64
      })
      if (!authenticated) {
        assert.notEqual(classifyE2EEAuth(plain, session, true).kind, 'invalid')
        keyed = input.deviceId === pairedDevice && proof('auth', phoneKeys.get(gw.id) ?? '')
        authenticated = keyed || input.deviceToken === pairingToken
        if (authenticated) send({ type: 'e2ee_authenticated', v: 2, transcriptHashB64: session.transcriptHashB64 })
        else send({ error: { code: 'unauthorized' } })
        return
      }
      const response = (result: object, streaming = false) => send({ id: input.id, ok: true, result, streaming })
      if (input.method === 'pairing.registerDeviceKey') {
        RegisterDeviceKeyParamsSchema.parse(input.params)
        assert(proof('register', input.params.devicePublicKeyB64))
        assert.equal(input.params.deviceLabel, 'iPhone')
        // Simulate the desktop owner granting Task access to the registered key.
        const grant = GatewayGrantSchema.parse({
          schemaVersion: 1, policy: 'owner-phone-v1', grantId: gw.grantId, gatewayId: gw.id,
          gatewayKey: publicEncryptionKey(gw), phoneKey: input.params.devicePublicKeyB64,
          ownerPrincipal: account.accountId, credentialRevision: 1, firstSequence: 0, grantedAt: Date.now()
        })
        phoneKeys.set(gw.id, grant.phoneKey)
        response({ deviceId: pairedDevice, credentialRevision: 1 })
      } else if (input.method === 'gateway.probe') {
        assert(keyed)
        GatewayReadRequestSchema.parse(input.params)
        response(probe(gw))
      } else if (input.method === 'gateway.snapshot') {
        assert(keyed)
        GatewayReadRequestSchema.parse(input.params)
        gw.snapshotCount++
        response(GatewaySnapshotSchema.parse({ cursor: cursor(gw), authorityEpoch: 1, records: gw.records }))
      } else if (input.method === 'gateway.events') {
        assert(keyed)
        const { after } = GatewayEventsRequestSchema.parse(input.params)
        assert.equal(after.sourceGatewayId, gw.id)
        for (const event of gw.events.slice(after.sequence)) response({ type: 'event', event }, true)
        stream = (frame) => response(frame, true)
        gw.subscriptions++
        gw.streams.add(stream)
        stream({ type: 'lease', probe: probe(gw) })
      } else if (input.method === 'gateway.submit' && input.params.delivery === 'live') {
        assert(keyed)
        const request = GatewaySubmitRequestSchema.parse(input.params)
        assert(request.delivery === 'live')
        response(applyCommand(gw, request.command))
      } else if (input.method === 'gateway.threads') {
        assert(keyed)
        const query = GatewayThreadsRequestSchema.parse(input.params)
        assert.equal(query.botId, bot.bot_id)
        response({ items: [{ id: gw.conversationId, botId: bot.bot_id, title: gw.taskTitle, status: 'running',
          conversationId: gw.conversationId, activityAt: Date.now() }] })
      } else if (input.method === 'gateway.thread') {
        assert(keyed)
        const query = GatewayThreadRequestSchema.parse(input.params)
        assert.equal(query.conversationId, gw.conversationId)
        response({ conversationId: gw.conversationId, messages: gw.transcript,
          running: true, botTurnEpoch: 'epoch-7', steerIntoTurnItemId: 'active-turn' })
      } else if (input.method === 'gateway.settleGateway') {
        assert(keyed)
        const request = GatewaySettleRequestSchema.parse(input.params)
        assert.equal(request.gatewayId, probe(gw).formerGateways?.[0].gatewayId)
        gw.formerState = request.choice === 'keep' ? 'kept' : 'removed'
        response(probe(gw))
      } else {
        send({ id: input.id, ok: false, error: { code: 'gateway_invalid_request' } })
      }
    } catch (error) {
      console.error(error)
      ws.close(1011)
    }
  })
}
server.listen(port, '127.0.0.1', () => console.log('Loopback contract services are ready.'))
