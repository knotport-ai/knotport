import type { AgentSessionHistoryPage } from '../../../../shared/agent-session/agent-session-wire'
import { join } from 'node:path'
import {
  BOT_ATTACHMENT_READ_CHUNK,
  BotAttachmentOwnerReadChunk
} from '../../../../shared/rpc-contract/bot-attachment-download'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import {
  botItemCommentImages,
  parseBotItemEventId,
  type BotItemEvent
} from '../../../../shared/bots/bot-items'
import { visibleItemEvent } from '../../../../shared/bots/bot-item-activity'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { BotItemRecord } from '../../../bots/bot-items-records'
import { eventViewOf } from '../../../bots/bot-items-rows'
import { getAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import {
  PairedAttachmentError,
  projectPairedAttachments,
  readPairedAttachmentChunk,
  type PairedAttachmentRecord
} from '../../../native-chat/agent-session-attachments/paired-attachment-file'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { gatewayMayMessageBotChat } from '../../gateway/gateway-bot-chat-access'
import { defineMethod, type RpcContext } from '../core'

function activeGrant(context: RpcContext) {
  if (context.caller?.kind !== 'paired-device') {
    throw new PairedAttachmentError(context.caller ? 'forbidden' : 'unauthorized')
  }
  if (
    context.caller.agent ||
    context.callerScope?.kind !== 'mobile' ||
    !context.pairedAttachmentGrant
  ) {
    throw new PairedAttachmentError('forbidden')
  }
  const blocked = context.pairedAttachmentGrant()
  if (blocked || context.signal?.aborted) {
    throw new PairedAttachmentError(blocked ?? 'revoked')
  }
}

function canProject(context: RpcContext): boolean {
  try {
    activeGrant(context)
    return true
  } catch {
    return false
  }
}

function isOwnerItem(
  runtime: KnotportRuntimeService,
  item: BotItemRecord | null
): item is BotItemRecord {
  return (
    item !== null &&
    item.actsForAccounts === null &&
    runtime.bots.enabled() &&
    runtime.bots.list().some(({ id }) => id === item.ownerBotId)
  )
}

function ownerAttachmentChat(runtime: KnotportRuntimeService, id: string): boolean {
  const record = getStructuredAgentSessionHost()?.deps.store.getConversation(id)
  const bot =
    record &&
    runtime.bots.enabled() &&
    botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
  return Boolean(bot && gatewayMayMessageBotChat(runtime, bot, id))
}

function itemPaths(event: BotItemEvent): string[] {
  if (event.kind !== 'commented' || !visibleItemEvent(event)) {
    return []
  }
  const files = Array.isArray(event.data.admittedFiles)
    ? event.data.admittedFiles.filter((path): path is string => typeof path === 'string')
    : []
  return [...botItemCommentImages(event.data).map(({ path }) => path), ...files]
}

function chatPaths(root: string, body: AgentJournalMessageItem): string[] {
  if (
    body.from !== undefined ||
    ('agentStart' in body && body.agentStart === true) ||
    ('orchestration' in body && body.orchestration !== undefined) ||
    (body.role !== 'user' && body.role !== 'assistant')
  ) {
    return []
  }
  return [
    ...(body.fileUploads ?? []).map(({ uploadId, name }) => join(root, uploadId, name)),
    ...body.blocks.flatMap((block) =>
      block.type === 'image-ref' && block.path ? [block.path] : []
    )
  ]
}

export async function projectItemAttachmentEvents(
  context: RpcContext,
  item: BotItemRecord,
  events: BotItemEvent[]
): Promise<BotItemEvent[]> {
  const store = getAgentSessionAttachmentStore()
  if (!store || !canProject(context) || !isOwnerItem(context.runtime, item)) {
    return events
  }
  const projected = await Promise.all(
    events.map(async (event) => {
      const mobileAttachments = await projectPairedAttachments(
        store.rootDir,
        ['item', item.uid, event.id],
        itemPaths(event)
      )
      return mobileAttachments.length > 0
        ? { ...event, data: { ...event.data, mobileAttachments } }
        : event
    })
  )
  return canProject(context) ? projected : events
}

export async function projectChatAttachmentMessage(
  conversationId: string,
  messageId: string,
  body: AgentJournalMessageItem
) {
  const store = getAgentSessionAttachmentStore()
  return store
    ? projectPairedAttachments(
        store.rootDir,
        ['chat', conversationId, messageId],
        chatPaths(store.rootDir, body)
      )
    : []
}

function pairedChatMetadataAllowed(context: RpcContext, conversationId: string): boolean {
  return canProject(context) && ownerAttachmentChat(context.runtime, conversationId)
}

export async function pairedAttachmentHistory<T extends { page: AgentSessionHistoryPage }>(
  context: RpcContext,
  conversationId: string,
  history: T
): Promise<T> {
  if (!pairedChatMetadataAllowed(context, conversationId)) {
    return history
  }
  const page = await projectPairedHistory(conversationId, history.page)
  return pairedChatMetadataAllowed(context, conversationId) ? { ...history, page } : history
}

export function projectPairedHistory<
  T extends { items?: readonly { itemId: string; body: { kind: string } }[] }
>(conversationId: string, page: T): Promise<T> {
  if (!page.items) {
    return Promise.resolve(page)
  }
  return Promise.all(
    page.items.map(async (item) => {
      if (item.body.kind !== 'message' || !isJournalMessage(item.body)) {
        return item
      }
      const mobileAttachments = await projectChatAttachmentMessage(
        conversationId,
        item.itemId,
        item.body
      )
      return mobileAttachments.length
        ? { ...item, body: { ...item.body, mobileAttachments } }
        : item
    })
  ).then((items) => ({ ...page, items }))
}

function isJournalMessage(body: { kind: string }): body is AgentJournalMessageItem {
  return body.kind === 'message' && 'blocks' in body && Array.isArray(body.blocks)
}

export const BOT_ATTACHMENTS_OWNER_READ_CHUNK = defineMethod({
  name: BOT_ATTACHMENT_READ_CHUNK,
  permission: 'workspace',
  share: 'not-shared',
  params: BotAttachmentOwnerReadChunk,
  handler: async (params, context) => {
    activeGrant(context)
    const runtime = context.runtime
    const attachments = getAgentSessionAttachmentStore()
    if (!attachments) {
      throw new PairedAttachmentError('not_found')
    }
    let record: PairedAttachmentRecord
    let paths: string[]
    let parentStillVisible: () => boolean | Promise<boolean>
    if ('itemId' in params) {
      const eventId = parseBotItemEventId(params.commentId)
      if (eventId === null || eventId < 1) {
        throw new PairedAttachmentError('not_found')
      }
      const store = runtime.botItems.store()
      const item = await store.get(params.itemId)
      if (!isOwnerItem(runtime, item)) {
        throw new PairedAttachmentError('not_found')
      }
      const [event] = await store.events(item.uid, eventId - 1, 1)
      if (event?.id !== eventId) {
        throw new PairedAttachmentError('not_found')
      }
      record = ['item', item.uid, params.commentId]
      paths = itemPaths(eventViewOf(event))
      parentStillVisible = async () => isOwnerItem(runtime, await store.get(item.uid))
    } else {
      const { conversationId, messageId } = params
      if (!ownerAttachmentChat(runtime, conversationId)) {
        throw new PairedAttachmentError('not_found')
      }
      const message = await getStructuredAgentSessionHost()?.historyItem(conversationId, messageId)
      if (message?.itemId !== messageId || message.body.kind !== 'message') {
        throw new PairedAttachmentError('not_found')
      }
      record = ['chat', conversationId, messageId]
      paths = chatPaths(attachments.rootDir, message.body)
      parentStillVisible = () => ownerAttachmentChat(runtime, conversationId)
    }
    activeGrant(context)
    const result = await readPairedAttachmentChunk(
      attachments.rootDir,
      record,
      paths,
      params.attachmentId,
      params.offset
    )
    if (!(await parentStillVisible())) {
      throw new PairedAttachmentError('not_found')
    }
    activeGrant(context)
    return result
  }
})
