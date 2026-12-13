// Encrypted Private Mode Bot permission, reply, and working-status dispatch helpers.
import { randomUUID } from 'node:crypto'
import type { EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pBotRunStatusPush, P2pPushEvent } from '../../shared/p2p/p2p-events'
import type {
  P2pActiveTransport,
  P2pBotAvatarDescriptor,
  P2pBotMessageMeta,
  P2pMessageMention
} from '../../shared/p2p/p2p-wire'
import { sendEncryptedPayload, type P2pPipelineContext } from './p2p-envelope-pipeline'
import { P2pKeyChangedError } from './p2p-session-handshake'
import type { PrivateBotPermissionRecord, PrivateMessageRecord } from './p2p-store-db'

export async function dispatchPrivateChatMessage(
  ctx: P2pPipelineContext,
  params: {
    peerEndpointId: P2pEndpointId
    body: string
    replyToMessageId?: string
    threadId?: string
    mentions?: P2pMessageMention[]
    peerBundle?: EndpointKeyBundle
  }
): Promise<{
  peerId: P2pEndpointId
  message: PrivateMessageRecord
  activeTransport: P2pActiveTransport
  delivered: boolean
}> {
  const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
  const nowIso = ctx.now().toISOString()
  const messageId = randomUUID()
  const mentions = params.mentions?.length ? params.mentions : undefined
  const threadId = params.threadId?.trim() || undefined
  const res = await sendEncryptedPayload(
    ctx,
    peerId,
    {
      type: 'p2p.chat.message',
      messageId,
      body: params.body,
      replyToMessageId: params.replyToMessageId,
      ...(threadId ? { threadId } : {}),
      senderKind: 'person',
      ...(mentions ? { mentions } : {}),
      createdAt: nowIso
    },
    {
      peerBundle: params.peerBundle,
      messageMeta: {
        messageId,
        body: params.body,
        replyToMessageId: params.replyToMessageId,
        ...(threadId ? { threadId } : {}),
        senderKind: 'person',
        mentions
      }
    }
  )
  const stored = ctx.store.listPrivateMessages(peerId, 500).find((m) => m.messageId === messageId)
  if (!stored) {
    throw new Error(`Committed private message ${messageId} missing from local store`)
  }
  return { peerId, message: stored, activeTransport: res.activeTransport, delivered: res.delivered }
}

export async function dispatchPrivateBotPermission(
  ctx: P2pPipelineContext,
  emitEvent: (event: P2pPushEvent) => void,
  params: {
    peerEndpointId: P2pEndpointId
    botId: string
    botName: string
    mentionableBy: 'owner' | 'members'
    avatar?: P2pBotAvatarDescriptor
    peerBundle?: EndpointKeyBundle
  }
): Promise<{
  bot: PrivateBotPermissionRecord
  delivered: boolean
  activeTransport: P2pActiveTransport
}> {
  const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
  const updatedAt = ctx.now().toISOString()
  const record: PrivateBotPermissionRecord = {
    peerEndpointId: peerId,
    botId: params.botId,
    ownerEndpointId: ctx.localEndpointId,
    botName: params.botName,
    mentionableBy: params.mentionableBy,
    ...(params.avatar ? { avatar: params.avatar } : {}),
    updatedAt
  }
  ctx.store.upsertPrivateBotPermission(record)
  emitEvent({ kind: 'bot_permission', peerEndpointId: peerId, bot: record })
  try {
    const res = await sendEncryptedPayload(
      ctx,
      peerId,
      {
        type: 'p2p.bot.permission',
        botId: params.botId,
        botName: params.botName,
        ownerEndpointId: ctx.localEndpointId,
        mentionableBy: params.mentionableBy,
        ...(params.avatar ? { avatar: params.avatar } : {}),
        updatedAt
      },
      { peerBundle: params.peerBundle }
    )
    return { bot: record, delivered: res.delivered, activeTransport: res.activeTransport }
  } catch (err) {
    if (err instanceof P2pKeyChangedError) {
      throw err
    }
    return { bot: record, delivered: false, activeTransport: 'offline_queued' }
  }
}

export async function dispatchPrivateBotReply(
  ctx: P2pPipelineContext,
  emitEvent: (event: P2pPushEvent) => void,
  params: {
    peerEndpointId: P2pEndpointId
    body: string
    botMeta: P2pBotMessageMeta
    replyToMessageId?: string
    threadId?: string
    peerBundle?: EndpointKeyBundle
  }
): Promise<{
  message: PrivateMessageRecord
  activeTransport: P2pActiveTransport
  delivered: boolean
}> {
  const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
  const nowIso = ctx.now().toISOString()
  const messageId = randomUUID()
  const threadId = params.threadId?.trim() || undefined
  const res = await sendEncryptedPayload(
    ctx,
    peerId,
    {
      type: 'p2p.chat.message',
      messageId,
      body: params.body,
      replyToMessageId: params.replyToMessageId,
      ...(threadId ? { threadId } : {}),
      senderKind: 'bot',
      botMeta: params.botMeta,
      createdAt: nowIso
    },
    {
      peerBundle: params.peerBundle,
      messageMeta: {
        messageId,
        body: params.body,
        replyToMessageId: params.replyToMessageId,
        ...(threadId ? { threadId } : {}),
        senderKind: 'bot',
        botMeta: params.botMeta
      }
    }
  )
  const stored = ctx.store.listPrivateMessages(peerId, 500).find((m) => m.messageId === messageId)
  if (!stored) {
    throw new Error(`Committed private bot reply ${messageId} missing from local store`)
  }
  emitEvent({
    kind: 'message_received',
    peerEndpointId: peerId,
    message: stored,
    activeTransport: res.activeTransport
  })
  return { message: stored, activeTransport: res.activeTransport, delivered: res.delivered }
}

export async function dispatchPrivateBotRunStatus(
  ctx: P2pPipelineContext,
  emitEvent: (event: P2pPushEvent) => void,
  params: {
    peerEndpointId: P2pEndpointId
    run: P2pBotRunStatusPush
    syncToPeer?: boolean
    peerBundle?: EndpointKeyBundle
  }
): Promise<void> {
  const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
  emitEvent({ kind: 'bot_run_status', peerEndpointId: peerId, run: params.run })
  if (params.syncToPeer === false) {
    return
  }
  await sendEncryptedPayload(
    ctx,
    peerId,
    {
      type: 'p2p.bot.status',
      runId: params.run.runId,
      botId: params.run.botId,
      botName: params.run.botName,
      ownerEndpointId: params.run.ownerEndpointId,
      ...(params.run.avatar ? { avatar: params.run.avatar } : {}),
      state: params.run.state,
      ...(params.run.stepLabel ? { stepLabel: params.run.stepLabel } : {}),
      ...(params.run.threadId ? { threadId: params.run.threadId } : {}),
      ...(params.run.triggerMessageId ? { triggerMessageId: params.run.triggerMessageId } : {}),
      startedAt: params.run.startedAt,
      updatedAt: params.run.updatedAt
    },
    { peerBundle: params.peerBundle }
  ).catch(() => {})
}
