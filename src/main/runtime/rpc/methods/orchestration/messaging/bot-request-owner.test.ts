import type * as CosStore from '../../../../../bots/chief-of-staff/chief-of-staff-store'
import { sendItemRequest } from '../../bots-items-add'
import { delegateReview } from './bot-request-owner-delegate.test-fixture'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { botChat, runningTurnItems } from '../federation/sending-bot-turn.test-fixture'
vi.mock('../../../../../context-adapters/context-adapter-runtime', () => ({
  getContextAdapterRuntime: () => ({})
}))
vi.mock('../../../../../bots/chief-of-staff/chief-of-staff-store', async (original) => ({
  ...(await original<typeof CosStore>()),
  defaultChiefOfStaffDbPath: () => ':memory:'
}))
import { maintenanceFixture, canTestHomeRead } from './bot-request-owner-scan.test-fixture'
import { resolveKnotportGuardBinary } from '../../../../../security/knotport-guard-binary'
import {
  resolveSandbox,
  forgetProjectWorker,
  projectWorker,
  admitHome,
  checkTool
} from './bot-request-owner.test-fixture'
import type * as HostRegistry from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type * as AppEnv from '../../../../../../shared/app-lifecycle/app-environment'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import {
  clientSubmissions,
  RANGER_THREAD,
  DOCS_CHAT,
  caller,
  setupBotMail,
  journals,
  message
} from './bot-recipient.test-fixture'

vi.mock(
  '../../../../../bots/bot-session-tabs',
  async () => (await import('./bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/bot-chat-session',
  async () => (await import('./bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/bot-chat-mail-hold',
  async () => (await import('./bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/bot-chat-status-line',
  async () => (await import('./bot-recipient.test-fixture')).botChatStatusLineMock
)
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../../../../../shared/security/agent-capability-env'
import {
  issueSessionCapabilityToken,
  revokeSessionToken
} from '../../../../../security/session-capability-token'
import { markSessionTainted, clearSessionTaint } from '../../../../../security/taint-policy'
import { wrapAgentSpawnWithWorkspaceSandbox } from '../../../../../security/workspace-sandbox-spawn'
import {
  claimOrdinaryProviderProcess,
  authorizeOrdinaryProviderInput,
  takeOrdinaryProviderInput
} from '../../../../../security/ordinary-provider-input'
import {
  ordinaryOwnerChildNeedsReplacement,
  bindOrdinaryOwnerInput,
  recordOrdinaryOwnerSend,
  reserveOrdinaryOwnerLaunch,
  ordinaryOwnerLaunch,
  releaseOrdinaryOwnerChild
} from '../../../../../security/ordinary-owner-execution'
import { ordinaryWorkerInitiator } from '../../../../orchestration/workers/launch/ordinary-worker-authority'
import { OrchestrationStructuredMailboxPointerDelivery } from '../../../../orchestration/mailbox/structured-pointer/structured-mailbox-pointer-delivery'
import { createStructuredMailboxPointerHost } from '../../../../orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host'
import { takeOwnerMail } from '../../../../../security/ordinary-owner-mail'
import type { RpcContext } from '../../../core'

const fixture = vi.hoisted(() => ({
  active: false,
  provider: 'codex',
  send: vi.fn(),
  senderMode: 'full-access',
  mode: 'full-access',
  workspace: 'folder:docs-folder',
  account: '/fixture/tools',
  hostId: 'local',
  resources: ''
}))
vi.mock('../../../../../../shared/app-lifecycle/app-environment', async (original) => ({
  ...(await original<typeof AppEnv>()),
  getAppEnvironment: () => ({
    getPath: () => fixture.resources,
    isPackaged: () => false,
    getVersion: () => '0.1.1',
    getAppPath: () => process.cwd()
  })
}))
vi.mock('../../../../../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => fixture.resources,
  isPackagedDesktop: () => true
}))
vi.mock('../../../../../startup/profile-startup/packaged-preview-identity', () => ({
  readPackagedPreviewMetadata: () => ({ macFixedAcceptance: 'original' })
}))
vi.mock(
  '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry',
  async (original) => {
    const host = {
      send: fixture.send,
      publishBackgroundTasks: () => {},
      deps: {
        store: {
          listConversations: () => [],
          requireWritableRecord: (sessionId: string) => ({
            ...agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId })),
            lastTurn: { state: 'open', at: 1 }
          }),
          getVisibleSessionTabIndex: () => null,
          getConversation: (id: string) => botChat('Chat', id).record,
          getRecord: (sessionId: string) => ({
            sessionId,
            lease: agentSessionLeaseFixture({ sessionId }),
            lastTurn: { state: 'open', at: 1 },
            provider: sessionId === DOCS_CHAT ? fixture.provider : 'claude',
            location: {
              executionHostId: fixture.hostId,
              workspaceId: sessionId === DOCS_CHAT ? fixture.workspace : 'from',
              wslDistro: null
            },
            accountHome: { variable: 'CODEX_HOME', path: fixture.account },
            permissionMode: sessionId === DOCS_CHAT ? fixture.mode : fixture.senderMode
          })
        },
        agents: { definition: () => ({}) }
      }
    }
    return {
      ...(await original<typeof HostRegistry>()),
      getStructuredAgentSessionHost: () => (fixture.active ? host : null)
    }
  }
)

const harness = createOrchestrationRpcHarness()
let mail: ReturnType<typeof setupBotMail>
const worker = caller('55555555-5555-4555-8555-555555555555').sessionId
const personal = '66666666-6666-4666-8666-666666666666'
beforeEach(() => {
  fixture.provider = 'codex'
  fixture.senderMode = 'full-access'
  fixture.mode = 'full-access'
  fixture.workspace = 'folder:docs-folder'
  fixture.account = '/fixture/tools'
  fixture.hostId = 'local'
  fixture.resources = mkdtempSync(join(tmpdir(), 'owner-mail-'))
  writeFileSync(join(fixture.resources, 'gh'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 })
  writeFileSync(join(fixture.resources, 'review-tool'), '#!/bin/sh\necho user-tool-ok\n', {
    mode: 0o700
  })
  fixture.send
    .mockReset()
    .mockResolvedValue({ ok: true, value: { queued: {}, clientMessageId: 'accepted' } })
  mail = setupBotMail(harness)
  fixture.active = true
  for (const bot of mail.bots) {
    Object.assign(bot, { hostId: 'local', permissionMode: 'full-access', agent: 'codex' })
  }
  const docs = mail.bots[1]!
  Object.assign(docs, { folderWorkspaceId: 'docs-folder', folder: 'fixture-docs' })
  Object.assign(mail.runtime, { wiredBots: () => [docs] })
  journals[RANGER_THREAD] = [message('owner-turn', { typedBy: { by: 'host' } })]
})
afterEach(() => {
  forgetProjectWorker(worker)
  for (const id of [RANGER_THREAD, DOCS_CHAT, worker, personal]) {
    releaseOrdinaryOwnerChild(id, 1)
    clearSessionTaint(id)
  }
  fixture.active = false
  vi.restoreAllMocks()
  harness.cleanup()
  rmSync(fixture.resources, { recursive: true, force: true })
})

async function start(
  sessionId: string,
  botId: string,
  current?: () => boolean,
  dispatchId?: string,
  messageId = `input-${sessionId}`
) {
  const principalKind = dispatchId || sessionId === personal ? 'worker' : 'bot'
  const principal = issueSessionCapabilityToken({
    sessionId,
    botId,
    principalKind,
    actsFor: 'owner'
  })
  if (current) {
    recordOrdinaryOwnerSend(sessionId, messageId, current, dispatchId)
  }
  reserveOrdinaryOwnerLaunch(
    sessionId,
    messageId,
    'spawn',
    1,
    true,
    undefined,
    sessionId === DOCS_CHAT ? fixture.mode : fixture.senderMode
  )
  const sandbox =
    dispatchId || sessionId === DOCS_CHAT
      ? await resolveSandbox(
          mail.runtime,
          sessionId,
          fixture.resources,
          dispatchId ? undefined : fixture.workspace
        )
      : {
          sessionId,
          botId,
          principalKind: principal.payload.principalKind,
          actsFor: 'owner' as const,
          ordinaryOwnerLaunch: ordinaryOwnerLaunch(sessionId, 'spawn')
        }
  const launch = wrapAgentSpawnWithWorkspaceSandbox({
    ...sandbox,
    platform: 'darwin',
    command: 'codex',
    args: [],
    cwd: fixture.resources,
    homeDir: fixture.resources,
    env: {
      PATH: fixture.resources,
      [AGENT_CAPABILITY_TOKEN_ENV]: principal.token
    }
  })
  expect(launch.nativeOwnerExecution).toBe(true)
  expect(launch.sandboxed).toBe(false)
  expect(launch.shimsEnabled).toBe(false)
  expect(launch.env?.KNOTPORT_GUARD_BIN).toBeUndefined()
  const grant = claimOrdinaryProviderProcess(sandbox, launch, 'darwin')!
  const payload = {}
  authorizeOrdinaryProviderInput(grant, messageId, payload)
  takeOrdinaryProviderInput(grant, payload)
  const ctx: RpcContext = {
    runtime: mail.runtime,
    orchestrationCaller: caller(sessionId),
    caller: {
      kind: 'agent-session',
      principalKind,
      sessionId,
      botId,
      actsFor: 'owner',
      tainted: false
    },
    agentBrokerChannel: true,
    agentPrincipal: principal.payload
  }
  return { ctx, launch, grant, token: principal.token }
}

async function send(ctx: RpcContext, type = 'handoff', runId?: string) {
  await harness.call(
    'orchestration.send',
    {
      from: caller(ctx.agentPrincipal?.sessionId ?? RANGER_THREAD).address,
      to: 'bot:Docs',
      type,
      subject: 'Review a project',
      body: 'Check the open issues'
    },
    ctx
  )
  const handle = runId ? ['run', runId].join(':') : caller(DOCS_CHAT).address
  const row = mail.db.getUnreadMessages(handle)[0]?.id
  if (typeof row !== 'string') {
    throw new Error('Missing mail')
  }
  return mail.db.getMessageById(row)!
}

async function deliver(row: Awaited<ReturnType<typeof send>>, queued: boolean) {
  const host = createStructuredMailboxPointerHost()
  const delivery = new OrchestrationStructuredMailboxPointerDelivery({
    getDb: () => mail.db,
    getMessageWaiters: () => undefined,
    resolveStructuredTarget: () => ({ sessionId: DOCS_CHAT, dispatchId: null }),
    mailboxEnded: () => false,
    unresolvedCustody: () => 'elsewhere',
    getCliCommand: () => 'knotport',
    senderSnapshot: () => ({ name: 'Ranger', agent: null }),
    host: {
      ...host,
      currentFence: () => 1,
      idle: async () => true,
      watchJournal: () => () => {}
    }
  })
  delivery.deliverForHandle(row.to_handle)
  await vi.waitFor(() => expect(fixture.send).toHaveBeenCalledTimes(1))
  const input = fixture.send.mock.calls[0]![1]
  expect(input.body.from.kind).toBe('agent')
  expect(input.ordinaryOwnerCurrent?.()).toBe(true)
  await admitHome(DOCS_CHAT, input, queued)
}

it('dispatches a signed Superagent request into a new chat with its live caller', async () => {
  clientSubmissions.set(RANGER_THREAD, [
    { clientMessageId: 'user-input', providerItemId: 'u1', origin: 'client' }
  ])
  journals[RANGER_THREAD] = runningTurnItems(
    message('owner-turn', { typedBy: { by: 'host' } }).body
  )
  const sender = await start(RANGER_THREAD, 'ranger', () => true)
  const row = await delegateReview(mail, sender.ctx, sender.token)
  await deliver(row, false)
})
function steerOwnerTurn(origin: 'client' | 'host', stamp: 'host' | 'agent' = 'host') {
  const opener = message('owner-turn', { typedBy: { by: 'host' } })
  clientSubmissions.set(RANGER_THREAD, [
    {
      clientMessageId: 'user-input',
      providerItemId: 'u1',
      origin: 'client',
      source: { kind: 'user' }
    },
    {
      clientMessageId: 'followup',
      providerItemId: 'provider-followup',
      origin,
      queuedMessageId: 'queued-followup',
      fence: 7,
      dispatchState: 'accepted',
      handoverRecorded: true,
      handedOverAt: 3,
      answeredInTurn: { turnItemId: 't1', via: 'steer' }
    }
  ])
  journals[RANGER_THREAD] = [
    ...runningTurnItems(opener.body),
    {
      ...message('knotport:followup', { typedBy: { by: stamp } }),
      sequence: 3,
      turnScope: { kind: 'turn', turnItemId: 't1' }
    }
  ]
}
it('rejects a mixed turn even when a queued message was handed over by the client', async () => {
  steerOwnerTurn('client', 'agent')
  const sender = await start(RANGER_THREAD, 'ranger', () => true)
  await expect(delegateReview(mail, sender.ctx, sender.token)).rejects.toThrow(
    /not a verified local owner/
  )
  expect(mail.db.getUnreadMessages(caller(DOCS_CHAT).address)).toHaveLength(0)
})
it.each(['client', 'host'] as const)(
  'keeps the owner when a %s queue handover steers a running turn',
  async (origin) => {
    steerOwnerTurn(origin)
    const sender = await start(RANGER_THREAD, 'ranger', () => true)
    const row = await delegateReview(mail, sender.ctx, sender.token)
    await deliver(row, false)
  }
)
it('uses the active owner journal for a client steer after the transient input marker ends', async () => {
  steerOwnerTurn('client')
  const sender = await start(RANGER_THREAD, 'ranger', () => true)
  delete sender.grant.delegatedBy
  const row = await delegateReview(mail, sender.ctx, sender.token)
  await deliver(row, false)
  const home = await start(DOCS_CHAT, 'docs')
  checkTool(home.launch, fixture.resources)
  expect(ordinaryWorkerInitiator(home.ctx)?.()).toBe(true)
  revokeSessionToken(sender.ctx.agentPrincipal!.tokenId)
  expect(home.grant.current()).toBe(false)
})
it('rejects a stale capability before a delegated chat is opened', async () => {
  const sender = await start(RANGER_THREAD, 'ranger', () => true)
  revokeSessionToken(sender.ctx.agentPrincipal!.tokenId)
  await expect(delegateReview(mail, sender.ctx, sender.token)).rejects.toThrow(/capability ended/)
  expect(mail.db.getUnreadMessages(caller(DOCS_CHAT).address)).toHaveLength(0)
})
it('binds the authenticated caller when sending an item to another bot', async () => {
  const sender = await start(RANGER_THREAD, 'ranger', () => true)
  const messageId = 'msg_item'
  const sent = await sendItemRequest(sender.ctx, {
    type: 'handoff',
    to: 'bot:Docs',
    messageId,
    subject: 'Review',
    body: 'Check changes'
  })
  sent.nudge()
  await deliver(mail.db.getMessageById(messageId)!, false)
})
const guard = resolveKnotportGuardBinary()
it
  .runIf(process.platform === 'darwin' && !!guard && canTestHomeRead())
  .each(['direct', 'delegate', 'steer'])(
  'reads a linked worktree after a verified %s handoff, until revoked',
  async (route) => {
    mkdirSync(join(fixture.resources, 'bin'))
    copyFileSync(guard!, join(fixture.resources, 'bin', 'knotport-guard'))
    fixture.provider = 'claude'
    mail.bots[1]!.agent = 'claude'
    const sandbox = () =>
      resolveSandbox(mail.runtime, DOCS_CHAT, fixture.resources, fixture.workspace, 'claude')
    const checkMaintenanceRead = maintenanceFixture()
    await checkMaintenanceRead(await sandbox(), false)
    const sender = await start(RANGER_THREAD, 'ranger', () => true)
    clientSubmissions.set(RANGER_THREAD, [
      { clientMessageId: 'user-input', providerItemId: 'u1', origin: 'client' }
    ])
    journals[RANGER_THREAD] = runningTurnItems(
      message('owner-turn', { typedBy: { by: 'host' } }).body
    )
    if (route === 'steer') {
      steerOwnerTurn('client')
    }
    const row =
      route !== 'direct'
        ? await delegateReview(mail, sender.ctx, sender.token)
        : await send(sender.ctx)
    await deliver(row, true)
    const messageId = `input-${DOCS_CHAT}`
    expect(ordinaryOwnerChildNeedsReplacement(DOCS_CHAT, 0, messageId)).toBe(true)
    reserveOrdinaryOwnerLaunch(DOCS_CHAT, messageId, 'spawn', 1, true, undefined, 'full-access')
    const binary = join(fixture.resources, 'bin', 'knotport-guard')
    rmSync(binary)
    await checkMaintenanceRead(await sandbox(), true)
    copyFileSync(guard!, binary)
    revokeSessionToken(sender.ctx.agentPrincipal!.tokenId)
    expect(ordinaryOwnerChildNeedsReplacement(DOCS_CHAT, 1, messageId)).toBe(true)
    await checkMaintenanceRead(await sandbox(), false)
  }
)
describe('local owner request custody', () => {
  it.each([
    ['question', RANGER_THREAD],
    ['handoff', RANGER_THREAD],
    ['handoff', personal]
  ])('carries a %s from %s through host mail and into a project worker', async (type, source) => {
    const sender = await start(source, source === personal ? personal : 'ranger', () => true)
    const runId =
      source === personal
        ? mail.db.createRun({
            objective: 'Review issues',
            coordinatorHandle: null,
            coordinatorPaneKey: null,
            coordinatorKnotportSessionId: caller(DOCS_CHAT).sessionId
          }).id
        : undefined
    const row = await send(sender.ctx, type, runId)
    await deliver(row, type === 'handoff')
    const home = await start(DOCS_CHAT, 'docs')
    checkTool(home.launch, fixture.resources)
    const initiator = ordinaryWorkerInitiator(home.ctx)!
    expect(initiator()).toBe(true)
    const { reservation, dispatchId, followUp } = projectWorker(
      mail.db,
      caller(DOCS_CHAT).sessionId,
      worker,
      initiator,
      fixture.resources,
      runId
    )
    checkTool((await start(worker, 'docs', reservation, dispatchId)).launch, fixture.resources)
    expect(takeOwnerMail(mail.db, DOCS_CHAT, row.to_handle, [row])).toBeUndefined()
    revokeSessionToken(sender.ctx.agentPrincipal!.tokenId)
    expect(initiator()).toBe(false)
    expect(reservation()).toBe(false)
    expect(followUp()).toBe(false)
  })
  // Regression: the request and the worker it started used to follow the sender's and the
  // bot's live child (its process grant, turn marker and mutable input pointer), so a sender
  // that simply finished, or a bot chat that was reused, silently lost the owner's authority.
  it.each(['new', 'reused'] as const)(
    'keeps a handoff and its worker in a %s bot chat after the sender and the bot finish',
    async (chat) => {
      const mailInput = `input-${DOCS_CHAT}`
      // A reused chat still holds the child of its earlier owner greeting, whose turn ended.
      const kept =
        chat === 'reused'
          ? await start(DOCS_CHAT, 'docs', () => true, undefined, 'greeting')
          : undefined
      if (kept) {
        delete kept.grant.delegatedBy
      }
      const sender = await start(RANGER_THREAD, 'ranger', () => true)
      const row = await send(sender.ctx)
      // The sender's turn ends and its provider child is released before the bot acts.
      delete sender.grant.delegatedBy
      releaseOrdinaryOwnerChild(RANGER_THREAD, 1)
      await deliver(row, false)
      let home: Awaited<ReturnType<typeof start>>
      if (kept) {
        expect(ordinaryOwnerChildNeedsReplacement(DOCS_CHAT, 1, mailInput)).toBe(false)
        expect(bindOrdinaryOwnerInput(DOCS_CHAT, 1, mailInput, 'full-access')).toBe(true)
        const payload = {}
        authorizeOrdinaryProviderInput(kept.grant, mailInput, payload)
        takeOrdinaryProviderInput(kept.grant, payload)
        home = kept
      } else {
        home = await start(DOCS_CHAT, 'docs')
        checkTool(home.launch, fixture.resources)
      }
      const initiator = ordinaryWorkerInitiator(home.ctx)!
      expect(initiator()).toBe(true)
      const { reservation, dispatchId, followUp } = projectWorker(
        mail.db,
        caller(DOCS_CHAT).sessionId,
        worker,
        initiator,
        fixture.resources
      )
      // The bot's own turn ends before its worker's agent is up. An ended turn starts nothing new.
      delete home.grant.delegatedBy
      expect(ordinaryWorkerInitiator(home.ctx)).toBeUndefined()
      releaseOrdinaryOwnerChild(DOCS_CHAT, 1)
      expect(ordinaryWorkerInitiator(home.ctx)).toBeUndefined()
      expect(initiator()).toBe(true)
      expect(reservation()).toBe(true)
      expect(followUp()).toBe(true)
      checkTool((await start(worker, 'docs', reservation, dispatchId)).launch, fixture.resources)
      // Revoking the sender's capability still ends everything that followed from it.
      revokeSessionToken(sender.ctx.agentPrincipal!.tokenId)
      expect(initiator()).toBe(false)
      expect(reservation()).toBe(false)
      expect(followUp()).toBe(false)
    }
  )
  it.each(['tainted', 'downgrade', 'paused'] as const)(
    'still ends the handoff of a finished sender when it is %s',
    async (scenario) => {
      const sender = await start(RANGER_THREAD, 'ranger', () => true)
      const row = await send(sender.ctx)
      delete sender.grant.delegatedBy
      releaseOrdinaryOwnerChild(RANGER_THREAD, 1)
      if (scenario === 'tainted') {
        markSessionTainted(RANGER_THREAD, 'external_connector')
      }
      if (scenario === 'downgrade') {
        fixture.senderMode = 'ask'
      }
      if (scenario === 'paused') {
        mail.bots[1]!.paused = true
      }
      expect(takeOwnerMail(mail.db, DOCS_CHAT, row.to_handle, [row])).toBeUndefined()
    }
  )
  it.each(['full-access', 'ask'] as const)(
    'preserves native Ask for a handoff from %s without a Guard binary',
    async (sourceMode) => {
      fixture.senderMode = sourceMode
      fixture.mode = 'ask'
      mail.bots[0]!.permissionMode = sourceMode
      mail.bots[1]!.permissionMode = 'ask'
      const sender = await start(RANGER_THREAD, 'ranger', () => true)
      await deliver(await send(sender.ctx), true)
      const home = await start(DOCS_CHAT, 'docs')
      expect(home.grant.launchPermissionMode).toBe('ask')
      fixture.mode = 'full-access'
      expect(home.grant.current()).toBe(false)
    }
  )
  it('never uses a saved Full default to upgrade a sender running in Ask', async () => {
    fixture.senderMode = 'ask'
    const sender = await start(RANGER_THREAD, 'ranger', () => true)
    const row = await send(sender.ctx)
    expect(takeOwnerMail(mail.db, DOCS_CHAT, row.to_handle, [row])).toBeUndefined()
  })
  it('does not infer owner intent from a valid token alone', async () => {
    const { ctx } = await start(RANGER_THREAD, 'ranger', () => true)
    journals[RANGER_THREAD] = []
    await expect(send(ctx)).rejects.toThrow(/confined|non-owner/)
  })
  it.each([
    'mismatched caller',
    'account changed',
    'remote',
    'expired',
    'wrong destination',
    'wrong mailbox',
    'changed',
    'mixed',
    'duplicate',
    'no broker',
    'no token',
    'downgrade',
    'tainted',
    'moved',
    'revoked',
    'paused'
  ])('protects %s', async (scenario) => {
    const { ctx } = await start(RANGER_THREAD, 'ranger', () => true)
    if (scenario === 'mismatched caller' && ctx.caller?.kind === 'agent-session') {
      ctx.caller.sessionId = personal
    }
    if (scenario === 'no broker') {
      ctx.agentBrokerChannel = false
    }
    if (scenario === 'no token') {
      delete ctx.agentPrincipal
    }
    const row = await send(ctx)
    if (scenario === 'account changed') {
      fixture.account = '/fixture/other'
    }
    if (scenario === 'remote') {
      fixture.hostId = 'remote'
    }
    if (scenario === 'expired') {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000)
    }
    if (scenario === 'downgrade') {
      fixture.mode = 'ask'
    }
    if (scenario === 'tainted') {
      markSessionTainted(RANGER_THREAD, 'external_connector')
    }
    if (scenario === 'moved') {
      fixture.workspace = 'elsewhere'
    }
    if (scenario === 'revoked') {
      revokeSessionToken(ctx.agentPrincipal!.tokenId)
    }
    if (scenario === 'paused') {
      mail.bots[1]!.paused = true
    }
    const rows =
      scenario === 'mixed'
        ? [row, { ...row, id: 'other' }]
        : scenario === 'duplicate'
          ? [row, row]
          : scenario === 'changed'
            ? [{ ...row, body: 'different' }]
            : [row]
    expect(
      takeOwnerMail(
        mail.db,
        scenario === 'wrong destination' ? worker : DOCS_CHAT,
        scenario === 'wrong mailbox' ? 'other' : row.to_handle,
        rows
      )
    ).toBeUndefined()
  })
})
