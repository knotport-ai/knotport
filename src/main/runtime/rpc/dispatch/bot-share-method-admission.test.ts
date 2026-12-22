import { join } from 'node:path'
import { z } from 'zod'
import { describe, expect, it, vi } from 'vitest'
import { emptyChatReusableBy } from '../../../bots/team-share/bot-share-chats'
import { BOT_SHARE_SCOPED_METHODS } from '../../../../shared/bots/bot-share-rpc-methods'
import { botShareMethodNames } from '../methods/rpc-method-share'
import { AgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store'
import { setAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { ALL_RPC_METHODS } from '../methods/rpc-method-registry'
import {
  installShareTestHost,
  SHARED,
  OTHER,
  SCOPE,
  ids,
  SESSIONS,
  directory,
  runtime,
  call,
  streamStatus,
  errorCode
} from './bot-share-admission.test-fixture'

describe('the share guard', () => {
  installShareTestHost()
  it('stages an upload for any chat of the shared agent, so it can’t probe another agent’s', async () => {
    const upload = (sessionId: string) =>
      call('agentSessionAttachment.uploadStart', { sessionId, name: 'a.txt', byteLength: 1 })
    expect(errorCode(await upload(ids.alicesChat))).toBeNull()
    expect(errorCode(await upload(ids.ownersChat))).toBeNull()
    expect(errorCode(await upload(ids.alicesOtherBotChat))).toBe('not_found')
  })

  // A stored file's upload id is claimed by the chats whose messages carry it (the journal's claims).
  it('previews a stored attachment only when a chat of the shared agent claims it, right after a restart too', async () => {
    const root = join(directory, 'attachments')
    const theirs = join(root, '11111111-1111-4111-8111-111111111111', 'a.png')
    const owners = join(root, '22222222-2222-4222-8222-222222222222', 'b.png')
    const otherBots = join(root, '33333333-3333-4333-8333-333333333333', 'c.png')
    const claims = new Map([
      ['11111111-1111-4111-8111-111111111111', [ids.alicesChat]],
      ['22222222-2222-4222-8222-222222222222', [ids.ownersChat]],
      ['33333333-3333-4333-8333-333333333333', [ids.alicesOtherBotChat]]
    ])
    // As on a cold start: the store comes with the chat host, which the first call opens.
    vi.mocked(runtime.ensureStructuredAgentSessionHost).mockImplementation(async () => {
      setAgentSessionAttachmentStore(
        new AgentSessionAttachmentStore(root, {
          hasSession: () => true,
          claimingSessions: async (uploadId) => claims.get(uploadId) ?? []
        }),
        async () => {}
      )
      throw new Error('installed')
    })
    const read = (path: string) => call('agentSessionAttachment.read', { path })
    expect(errorCode(await read(theirs))).toBeNull()
    expect(errorCode(await read(owners))).toBeNull()
    expect(errorCode(await read(otherBots))).toBe('not_found')
    expect(errorCode(await read(join(directory, 'elsewhere.png')))).toBe('not_found')
  })

  // A composer chip's thumbnail reads the file back before any message claims it.
  it('previews an unsent upload to a chat of the shared agent, and none to another agent’s', async () => {
    const store = new AgentSessionAttachmentStore(join(directory, 'attachments'), {
      hasSession: () => true,
      claimingSessions: async () => []
    })
    setAgentSessionAttachmentStore(store, async () => {})
    const stored = async (sessionId: string): Promise<string> => {
      const callerKey = 'caller'
      const { uploadId } = await store.startUpload({
        callerKey,
        sessionId,
        name: 'a.png',
        byteLength: 1
      })
      await store.appendChunk({ callerKey, uploadId, offset: 0, contentBase64: 'AA==' })
      return (await store.commitUpload({ callerKey, uploadId })).path
    }
    const read = (path: string) => call('agentSessionAttachment.read', { path })
    expect(errorCode(await read(await stored(ids.alicesChat)))).toBeNull()
    expect(errorCode(await read(await stored(ids.bobsChat)))).toBeNull()
    expect(errorCode(await read(await stored(ids.alicesOtherBotChat)))).toBe('not_found')
  })

  it('lets New chat reopen only an empty chat of the asker’s own', () => {
    const forOwner = emptyChatReusableBy(runtime, null)
    const forAlice = emptyChatReusableBy(runtime, SCOPE)
    expect([ids.ownersChat, ids.unrecordedChat].filter(forOwner)).toHaveLength(2)
    expect([ids.alicesChat, ids.mixedChat, ids.bobsChat].some(forOwner)).toBe(false)
    expect(forAlice(ids.alicesChat)).toBe(true)
    expect([ids.ownersChat, ids.unrecordedChat, ids.bobsChat].some(forAlice)).toBe(false)
  })

  it('refuses a call naming another bot, and every method off the share list', async () => {
    expect(errorCode(await call('bots.chats', { botId: SHARED.id }))).toBeNull()
    expect(errorCode(await call('bots.chats', { botId: OTHER.id }))).toBe('not_found')
    expect(errorCode(await call('bots.chats', {}))).toBe('not_found')
    expect(errorCode(await call('bots.chats.seen', undefined))).toBe('forbidden')
  })

  it('streams a teammate the status of every chat of the shared agent alone', async () => {
    const theirs = SESSIONS.filter((session) => session.bot === SHARED).map((session) => session.id)
    expect(await streamStatus()).toEqual([
      ...theirs.map((id) => `snapshot:${id}`),
      ...theirs.map((id) => `name:${id}`),
      ...theirs.map((id) => `naming:${id}`),
      ...theirs.map((id) => `status:${id}`)
    ])
  })

  it('gives a teammate the shared bot’s roster line with where it is linked, without its SOUL.md', async () => {
    const response = await call('bots.roster', {})
    expect(response.ok && response.result).toEqual({
      bots: [
        {
          id: SHARED.id,
          name: 'Reviewer',
          agent: 'codex',
          paused: false,
          specialty: null,
          linked: ['Slack workspace T-SECRET']
        }
      ]
    })
  })

  it('answers a teammate’s status with its protocol and capabilities, nothing of this computer', async () => {
    const response = await call('status.get', undefined)
    const status = response.ok ? z.looseObject({}).parse(response.result) : null
    expect(status).toMatchObject({
      runtimeId: runtime.getRuntimeId(),
      capabilities: runtime.getStatus().capabilities,
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0
    })
    const shared = new Set([
      'runtimeId',
      'rendererGraphEpoch',
      'graphStatus',
      'authoritativeWindowId',
      'liveTabCount',
      'liveLeafCount',
      'runtimeProtocolVersion',
      'minCompatibleRuntimeClientVersion',
      'capabilities',
      'appVersion',
      'protocolVersion',
      'minCompatibleMobileVersion',
      'workspaceFilesReadOnly'
    ])
    expect(Object.keys(status ?? {}).filter((key) => !shared.has(key))).toEqual([])
  })

  // The whole share surface, read off each method's own decision: a change here is a security review.
  it('shares exactly these methods, each scoped one with its view', () => {
    // The shared agent's connectors are teammate-connectors.test.ts's.
    const connectors = /^(bots\.(composio|googleSetup|slack|tools)|google|webhooks)\./
    const shared = botShareMethodNames().filter((name) => !connectors.test(name))
    expect(shared.sort()).toEqual(
      [
        'agentSession.cancel',
        'agentSession.currentRequests',
        'agentSession.earlierOperations',
        'agentSession.find',
        'agentSession.history',
        'agentSession.item',
        'agentSession.liveTextShown',
        'agentSession.modelCatalog',
        'agentSession.options',
        'agentSession.queuedMessageDelete',
        'agentSession.queuedMessageEditHold',
        'agentSession.queuedMessageMove',
        'agentSession.queuedMessageSend',
        'agentSession.queuedMessageUpdate',
        'agentSession.queuedMessagesResume',
        'agentSession.queuedMessagesSendAll',
        'agentSession.readVisual',
        'agentSession.readVisualImage',
        'agentSession.respondToApproval',
        'agentSession.respondToQuestion',
        'agentSession.send',
        'agentSession.setOption',
        'agentSession.subscribe',
        'agentSession.subscribeStatus',
        'agentSession.switchProvider',
        'agentSession.unsubscribe',
        'agentSessionAttachment.read',
        'agentSessionAttachment.readTextChunk',
        'agentSessionAttachment.uploadAbort',
        'agentSessionAttachment.uploadAppend',
        'agentSessionAttachment.uploadCommit',
        'agentSessionAttachment.uploadStart',
        'bots.agentChoices',
        'bots.avatar.read',
        'bots.chat.open',
        'bots.chat.reset',
        'bots.chatTree',
        'bots.chats',
        'bots.chats.group.list',
        'bots.chats.group.organize',
        'bots.chats.group.write',
        'bots.chats.own',
        'bots.chats.search',
        'bots.chats.sidebar',
        'bots.items.owner.comment',
        'bots.items.owner.dismiss',
        'bots.items.owner.list',
        'bots.items.owner.mark',
        'bots.items.owner.opened',
        'bots.items.owner.reassign',
        'bots.items.owner.resolveLinks',
        'bots.items.owner.show',
        'bots.items.owner.snooze',
        'bots.items.owner.status',
        'bots.list',
        'bots.offer.answer',
        'bots.roster',
        'bots.session.start',
        'botShare.provisionPhone',
        'botShare.revokePhone',
        'pairing.getEndpoints',
        'pairing.provisionRelay',
        'status.get',
        'bots.activity',
        'bots.github.state',
        'bots.linear.state',
        'files.list',
        'files.read',
        'files.readChunk',
        'files.readDir',
        'files.readPreview',
        'files.searchPaths',
        'files.stat',
        'files.watch',
        'bots.update'
      ].sort()
    )
    const scoped = ALL_RPC_METHODS.filter(
      (method) => method.share !== 'not-shared' && method.share.kind === 'scoped'
    ).map((method) => method.name)
    expect(scoped.sort()).toEqual([...BOT_SHARE_SCOPED_METHODS].sort())
  })
})
