import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { postConnectorAction, sendGmailDraft, createCalendarEvent, tellBotCardAnswer } = vi.hoisted(
  () => ({
    postConnectorAction: vi.fn(),
    sendGmailDraft: vi.fn(),
    createCalendarEvent: vi.fn(),
    tellBotCardAnswer: vi.fn()
  })
)

vi.mock('../connector-cloud/connector-actions', () => ({ postConnectorAction }))
vi.mock('./rpc/methods/bots-offer-answer.js', () => ({ tellBotCardAnswer }))
vi.mock('../google/google-gmail-write', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendGmailDraft
}))
vi.mock('../google/google-calendar-write', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createCalendarEvent
}))
vi.mock('../google/google-api-client', () => ({
  googleApi: (account?: string) => ({ account })
}))
vi.mock('../google/google-credential-store', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGoogleAccounts: async () => [{ email: 'owner@example.com' }],
  readGoogleDefaultAccount: async () => ({ email: 'owner@example.com' })
}))

vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        getConversation: (sessionId: string) =>
          sessionId === 'sess-a' ? { location: { workspaceId: 'folder:ws-bot-a' } } : null
      }
    }
  })
}))

import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import { DatabaseSync } from 'node:sqlite'
import { installApprovedWriteHost } from '../context-adapters/approved-write-host'
import { installConnectorGrantBots } from '../context-adapters/connector-policy-store'
import {
  _resetContextAdapterRuntimeForTests,
  _setContextAdapterRuntimeForTests,
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from '../context-adapters/context-adapter-runtime'
import type { HostCredentialResolver } from '../context-adapters/host-credential-resolver'
import {
  issueSessionCapabilityToken,
  sessionCapabilityTokens
} from '../security/session-capability-token'
import type { AppleJob } from '../../shared/bots/apple-events'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { installAppleRoute } from '../apple-events/apple-route'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { evaluateLiveConnectorPermission } from '../context-adapters/live-connector-policy-gate'
import { externalClientPolicyInput } from '../context-adapters/live-connector-policy-input'
import { approvalOutcomeLine, createApprovedWriteHost } from './approved-write-runtime'
import { isAgentRpcCaller } from './rpc/callers/rpc-caller-identity'
import { RpcDispatcher } from './rpc/dispatcher'
import { DEFAULT_RPC_DISPATCH_CONFIG } from './rpc/methods/eager-rpc-method-registry'

const BOT = {
  id: 'bot-a',
  name: 'Alpha',
  google: true,
  folderWorkspaceId: 'ws-bot-a',
  chatSessionId: null
}
const SESSION = 'sess-a'
const OWNER = { isOwner: true }

let folder: string
let runtime: ReturnType<typeof fakeRuntime>
let context: ContextAdapterRuntime
let accounts: string[]
let bots: (typeof BOT)[]
const createRepoIssue = vi.fn()
const linearIssueCreate = vi.fn()
const notifyWriteApprovalsChanged = vi.fn()
const dispatchOwnerNotice = vi.fn()
/** Alerts that wait for the owner, until something says they were dealt with. */
let waiting: string[] = []

function hostAccounts(): HostCredentialResolver {
  return {
    listAccounts: async () =>
      accounts.map((accountId) => ({ accountId, accountLabel: accountId, status: 'connected' })),
    resolve: async () => 'unused',
    disconnect: async () => undefined,
    isCopy: async () => false
  }
}

function fakeRuntime() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the approved methods read only these members of the runtime.
  return {
    getRuntimeId: () => 'runtime-test',
    bots: { enabled: () => true, list: () => bots },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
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
    getRepoSlug: async (repo: string) => repo,
    createRepoIssue,
    linearIssueCreate,
    notifyWriteApprovalsChanged,
    dispatchOwnerNotice,
    attention: {
      settle: (dealtWith: (alert: { id: string; target: object }) => boolean) => {
        waiting = waiting.filter((id) => !dealtWith({ id, target: {} }))
      }
    },
    isWorkspaceNotificationMuted: () => false,
    requireStore: () => ({ getSettings: () => ({ notifications: undefined }) })
  } as never
}

/** What the bot's own CLI sends, over the agent channel. */
async function askAsBot(method: string, params: Record<string, unknown>): Promise<string> {
  const { token, payload } = issueSessionCapabilityToken({
    principalKind: 'bot',
    botId: BOT.id,
    sessionId: SESSION,
    actsFor: 'owner'
  })
  const dispatcher = new RpcDispatcher({ runtime: fakeRuntime(), ...DEFAULT_RPC_DISPATCH_CONFIG })
  const answer = await dispatcher.dispatch(
    {
      id: '1',
      authToken: 'test',
      method,
      params: method.startsWith('google.') ? { ...params, botToken: token } : params
    },
    {
      caller: {
        kind: 'agent-session',
        principalKind: 'bot',
        botId: BOT.id,
        sessionId: SESSION,
        actsFor: 'owner',
        tainted: false
      },
      agentPrincipal: payload,
      agentBrokerChannel: true
    }
  )
  return answer.ok ? 'ran' : answer.error.message
}

function onlyRequest(): WriteApprovalRequest {
  const waiting = context.approvalQueue.listPendingApprovals()
  expect(waiting).toHaveLength(1)
  return waiting[0]
}

const approve = (requestId: string) =>
  context.approvalQueue.approveWriteRequest({ requestId, caller: OWNER })

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'knotport-approved-write-'))
  accounts = ['owner@example.com']
  bots = [BOT]
  const google = hostAccounts()
  context = createContextAdapterRuntime({
    dbPath: join(folder, 'context.sqlite'),
    vaultRootDir: join(folder, 'vault'),
    host: { gmail: google, google_calendar: google, google_drive: google }
  })
  _setContextAdapterRuntimeForTests(context)
  installConnectorGrantBots({
    list: () => bots,
    find: (botId) => bots.find((bot) => bot.id === botId),
    refresh: () => undefined
  })
  runtime = fakeRuntime()
  installApprovedWriteHost(createApprovedWriteHost(runtime))
  sessionCapabilityTokens.resetForTests()
  vi.clearAllMocks()
  sendGmailDraft.mockResolvedValue({ sent: true, id: 'm1' })
  createCalendarEvent.mockResolvedValue({ id: 'e1' })
  createRepoIssue.mockResolvedValue({ ok: true, number: 42 })
  linearIssueCreate.mockResolvedValue({ id: 'lin-1' })
  postConnectorAction.mockResolvedValue({ ok: true, value: { ok: true, result: {} } })
  tellBotCardAnswer.mockResolvedValue({ sent: true })
  for (const connector of ['gmail', 'google_calendar', 'github', 'linear', 'slack', 'network']) {
    context.indexDb.setBotPermission(BOT.id, connector, 'ask_on_write')
  }
})

afterEach(() => {
  installApprovedWriteHost(null)
  _resetContextAdapterRuntimeForTests()
  sessionCapabilityTokens.resetForTests()
  rmSync(folder, { recursive: true, force: true })
})

describe('a write the live gate stopped runs once the owner approves it', () => {
  it('sends the approved Gmail draft from the account the bot would have used', async () => {
    expect(await askAsBot('google.gmail.send', { ref: 'draft-1' })).toMatch(/owner confirmation/)
    expect(sendGmailDraft).not.toHaveBeenCalled()
    const request = onlyRequest()
    expect(request).toMatchObject({
      requesterLabel: 'Alpha',
      principalType: 'bot',
      originSessionId: SESSION,
      accountId: 'owner@example.com',
      replay: {
        method: 'google.gmail.send',
        params: { ref: 'draft-1', account: 'owner@example.com' }
      }
    })
    expect(JSON.stringify(request)).not.toContain('kp_sct_v1')

    await expect(approve(request.id)).resolves.toMatchObject({ status: 'executed' })
    expect(sendGmailDraft).toHaveBeenCalledExactlyOnceWith(
      { account: 'owner@example.com' },
      'draft-1'
    )
    await expect(approve(request.id)).resolves.toMatchObject({ status: 'already_resolved' })
    expect(sendGmailDraft).toHaveBeenCalledTimes(1)
  })

  it('creates the approved calendar event, which has no context adapter', async () => {
    await askAsBot('google.calendar.create', {
      title: 'Review',
      start: '2026-05-04T10:00:00Z',
      end: '2026-05-04T11:00:00Z'
    })
    await expect(approve(onlyRequest().id)).resolves.toMatchObject({ status: 'executed' })
    expect(createCalendarEvent).toHaveBeenCalledTimes(1)
    expect(createCalendarEvent.mock.calls[0]?.[1]).toMatchObject({ title: 'Review' })
  })

  it('opens the approved GitHub issue and saves the approved Linear one', async () => {
    await askAsBot('github.createIssue', { repo: 'owner/repo', title: 'Bug', body: 'Steps' })
    await expect(approve(onlyRequest().id)).resolves.toMatchObject({ status: 'executed' })
    expect(createRepoIssue).toHaveBeenCalledExactlyOnceWith('owner/repo', 'Bug', 'Steps')

    await askAsBot('linear.issueCreate', { title: 'Follow up', team: 'ENG' })
    await expect(approve(onlyRequest().id)).resolves.toMatchObject({ status: 'executed' })
    expect(linearIssueCreate).toHaveBeenCalledTimes(1)
  })

  it('posts as the bot, under the approval, with the approved words', async () => {
    await askAsBot('connector.act', {
      sessionId: SESSION,
      verb: 'post',
      ref: 'slack:T1:C1',
      args: { text: 'Shipped', postId: 'try-1' }
    })
    const request = onlyRequest()
    // The CLI mints a new post id per try; the same words are still one question.
    await askAsBot('connector.act', {
      sessionId: SESSION,
      verb: 'post',
      ref: 'slack:T1:C1',
      args: { text: 'Shipped', postId: 'try-2' }
    })
    expect(onlyRequest().id).toBe(request.id)
    expect(postConnectorAction).not.toHaveBeenCalled()

    await expect(approve(request.id)).resolves.toMatchObject({ status: 'executed' })
    expect(postConnectorAction).toHaveBeenCalledTimes(1)
    expect(postConnectorAction.mock.calls[0]?.[1]).toMatchObject({
      botId: BOT.id,
      args: { text: 'Shipped', postId: 'try-1' }
    })
  })

  it('reads a refusal the method answered as a failure', async () => {
    createRepoIssue.mockResolvedValue({ ok: false, error: 'Issues are disabled' })
    await askAsBot('github.createIssue', { repo: 'owner/repo', title: 'Bug', body: '' })
    await expect(approve(onlyRequest().id)).resolves.toMatchObject({
      status: 'failed',
      error: 'Issues are disabled'
    })
  })
})

describe('an approved write of an attached agent', () => {
  const REMINDER = {
    action: 'createReminder',
    calendarId: 'list-1',
    title: 'Water the plants',
    timeZone: 'UTC'
  }

  function ask(group: HubToolGroup, replay: { method: string; params: Record<string, unknown> }) {
    const { client } = context.indexDb.externalClients.create({
      agent: 'claude',
      label: 'Claude Code',
      transport: 'stdio'
    })
    context.indexDb.grants.put(externalClientPrincipalKey(client.id), group, {
      mode: 'ask_on_write',
      principalType: 'external_client'
    })
    evaluateLiveConnectorPermission(
      externalClientPolicyInput(client, {
        connector: group,
        operation: 'write',
        actionKind: replay.method,
        payload: replay.params,
        summary: 'Change something',
        targetRepo: null,
        contextRuntime: context,
        replay
      })
    )
    return { client, request: onlyRequest() }
  }

  it('changes Apple data under the approval, without a second question', async () => {
    const run = vi.fn(async (_job: AppleJob) => ({ alreadyApplied: true }))
    const remove = installAppleRoute(runtime, run)
    const { request, client } = ask('apple-reminders', {
      method: 'bots.apple.perform',
      params: REMINDER
    })
    await expect(approve(request.id)).resolves.toMatchObject({ status: 'executed' })
    remove()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({
      botId: externalClientPrincipalKey(client.id),
      ownerApproved: true,
      operation: { ...REMINDER, idempotencyKey: request.id }
    })
  })

  it.each([
    ['mcpHub.proxyCall', 'host_mcp', { serverId: 'gone', tool: 'add', arguments: {} }],
    ['bots.apple.perform', 'apple-reminders', REMINDER]
  ] as const)('is refused for %s once the agent is detached', async (method, group, params) => {
    const { request, client } = ask(group, { method, params })
    context.indexDb.externalClients.revoke(client.id)
    await expect(approve(request.id)).resolves.toMatchObject({ status: 'failed' })
  })
})

describe('what stops an approved write', () => {
  async function askForMail(): Promise<string> {
    await askAsBot('google.gmail.send', { ref: 'draft-1' })
    return onlyRequest().id
  }

  it.each([
    ['off', 'connector_off', /no longer has access/],
    ['read', 'write_forbidden', /may only read/]
  ] as const)('the owner set the connector to %s first', async (mode, reason, sentence) => {
    const id = await askForMail()
    context.indexDb.setBotPermission(BOT.id, 'gmail', mode)
    const answer = await approve(id)
    expect(answer).toMatchObject({ status: 'failed', error: expect.stringMatching(sentence) })
    expect(sendGmailDraft).not.toHaveBeenCalled()
    expect(context.indexDb.listAuditLogs(BOT.id, 1)[0]).toMatchObject({ decision: 'deny', reason })
  })

  it('the account was disconnected', async () => {
    const id = await askForMail()
    accounts = []
    await expect(approve(id)).resolves.toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/no longer connected/)
    })
    expect(sendGmailDraft).not.toHaveBeenCalled()
  })

  it('the bot was deleted', async () => {
    const id = await askForMail()
    bots = []
    await expect(approve(id)).resolves.toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/was deleted/)
    })
    expect(sendGmailDraft).not.toHaveBeenCalled()
  })

  it('the repository left the allowlist', async () => {
    context.indexDb.setBotPermission(BOT.id, 'github', 'ask_on_write', undefined, {
      allowedRepos: ['owner/repo']
    })
    await askAsBot('github.createIssue', { repo: 'owner/repo', title: 'Bug', body: '' })
    context.indexDb.setBotPermission(BOT.id, 'github', 'ask_on_write', undefined, {
      allowedRepos: ['owner/other']
    })
    await expect(approve(onlyRequest().id)).resolves.toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/allowlist/)
    })
    expect(createRepoIssue).not.toHaveBeenCalled()
  })

  it('its stored arguments changed after it was asked for', async () => {
    const id = await askForMail()
    const db = new DatabaseSync(join(folder, 'context.sqlite'))
    db.prepare('UPDATE write_approval_requests SET replay_json = ? WHERE id = ?').run(
      JSON.stringify({
        schemaVersion: 1,
        method: 'google.gmail.send',
        params: { ref: 'draft-2', account: 'owner@example.com' }
      }),
      id
    )
    db.close()
    await expect(approve(id)).resolves.toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/changed after it was asked for/)
    })
    expect(sendGmailDraft).not.toHaveBeenCalled()
    expect(context.indexDb.listAuditLogs(BOT.id, 1)[0]).toMatchObject({
      reason: 'approval_mismatch'
    })
  })

  it('it came from a build that stored no arguments', async () => {
    const request = context.approvalQueue.enqueue({
      botId: BOT.id,
      connectorId: 'gmail',
      action: 'google.gmail.send',
      payload: {},
      summary: 'google.gmail.send on gmail'
    })
    await expect(approve(request.id)).resolves.toMatchObject({
      status: 'failed',
      error: 'This request was made by an older Knotport and cannot be run. Ask again.'
    })
  })

  it('the proof names a different call', async () => {
    const id = await askForMail()
    const host = createApprovedWriteHost(fakeRuntime())
    const digest = context.indexDb.getApprovalRequest(id)?.digest ?? ''
    context.indexDb.transitionApprovalStatus(id, 'pending', 'approved')
    const proof = {
      kind: 'approved-write' as const,
      requestId: id,
      digest,
      principalKey: BOT.id
    }
    const approved = { ref: 'draft-1', account: 'owner@example.com' }
    await expect(
      host.callAsOwner('google.gmail.send', { ...approved, ref: 'draft-2' }, proof)
    ).rejects.toThrow(/isn't the call/)
    await expect(host.callAsOwner('google.calendar.delete', approved, proof)).rejects.toThrow(
      /isn't the call/
    )
    await expect(host.callAsOwner('google.gmail.send', approved, proof)).resolves.toMatchObject({
      sent: true
    })
    expect(isAgentRpcCaller(proof)).toBe(false)
  })
})

describe('who hears about it', () => {
  it('announces the request once and tells the asking chat how it ended', async () => {
    await askAsBot('google.gmail.send', { ref: 'draft-1' })
    await askAsBot('google.gmail.send', { ref: 'draft-1' })
    const request = onlyRequest()
    expect(dispatchOwnerNotice).toHaveBeenCalledTimes(1)
    expect(dispatchOwnerNotice.mock.calls[0]?.[0]).toMatchObject({
      id: `write-approval:${request.id}`,
      title: 'Alpha needs your approval',
      attention: { category: 'approvals', deadlineAt: request.expiresAt }
    })
    expect(notifyWriteApprovalsChanged).toHaveBeenCalledWith([BOT.id])

    await approve(request.id)
    await vi.waitFor(() => expect(tellBotCardAnswer).toHaveBeenCalledTimes(1))
    expect(tellBotCardAnswer.mock.calls[0]?.slice(1)).toEqual([
      BOT.id,
      SESSION,
      `Approved and done: ${request.summary}`
    ])
  })

  it('tells the chat about a decline and an expiry, and wakes whoever waits', async () => {
    await askAsBot('google.gmail.send', { ref: 'draft-1' })
    const declined = onlyRequest()
    const waiting = context.approvalQueue.waitForSettlement(declined.id, 5_000)
    context.approvalQueue.rejectWriteRequest({ requestId: declined.id, caller: OWNER })
    await expect(waiting).resolves.toMatchObject({ status: 'rejected' })

    await askAsBot('google.gmail.send', { ref: 'draft-2' })
    const late = onlyRequest()
    context.approvalQueue.listPendingApprovals({ now: (late.expiresAt ?? 0) + 1 })
    await vi.waitFor(() => expect(tellBotCardAnswer).toHaveBeenCalledTimes(2))
    expect(tellBotCardAnswer.mock.calls.map((call) => call[3])).toEqual([
      `Declined: ${declined.summary}`,
      `Expired without an answer: ${late.summary}`
    ])
    expect(sendGmailDraft).not.toHaveBeenCalled()
  })

  it.each([
    ['said yes', (id: string) => approve(id)],
    [
      'said no',
      (id: string) => context.approvalQueue.rejectWriteRequest({ requestId: id, caller: OWNER })
    ],
    [
      'let it run out',
      () => context.approvalQueue.listPendingApprovals({ now: (onlyRequest().expiresAt ?? 0) + 1 })
    ]
  ])('lets go at once of the alert for it that still waits, once its owner %s', async (_, end) => {
    await askAsBot('google.gmail.send', { ref: 'draft-1' })
    const { id } = onlyRequest()
    waiting = [`write-approval:${id}`, 'write-approval:another', 'turn-1']
    await end(id)
    expect(waiting).toEqual(['write-approval:another', 'turn-1'])
  })

  it('answers a wait that runs out with the request still pending', async () => {
    await askAsBot('google.gmail.send', { ref: 'draft-1' })
    const request = onlyRequest()
    await expect(context.approvalQueue.waitForSettlement(request.id, 10)).resolves.toMatchObject({
      status: 'pending'
    })
    expect(approvalOutcomeLine(request)).toBeNull()
  })
})
