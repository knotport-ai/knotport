// One-time backward-compatibility migration of pre-Phase-4 local `bot_groups` into unified
// `Conversation(kind = 'group', origin = 'imported')` records via chunked `import-history`.
// Migrates main-room human posts and final Bot prose replies only (omits tool traces and side threads).
import { createHash } from 'node:crypto'
import type { AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type BotId,
  type ClientMessageId,
  type ConversationId,
  type GroupSpeakingModeView
} from '../../../shared/conversations/chat-view'
import {
  createGroupConversationBody,
  type GroupBotMemberInput
} from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import type { ChatStoreSession } from './chat-store-ops'
import type { ChatSyncClient } from './chat-sync-client'

const LEGACY_IMPORT_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
const LEGACY_MSG_NAMESPACE = '6ba7b811-9dad-11d1-80b4-00c04fd430c8'
const IMPORT_BATCH_SIZE = 100

/** Deterministic RFC 4122 v5 UUID from a namespace UUID and input string. */
export function deterministicUuidV5(namespaceUuid: string, name: string): string {
  const nsHex = namespaceUuid.replace(/-/g, '')
  const nsBytes = Buffer.from(nsHex, 'hex')
  const hash = createHash('sha1').update(nsBytes).update(name, 'utf8').digest()
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export type LegacyBotGroupMemberSnapshot = {
  botId: string
  sessionId: string
  displayName: string
  agentKind: string
  avatarSeed?: string
  speakingMode?: 'conversation' | 'when_mentioned' | 'join_in' | 'muted'
}

export type LegacyBotGroupTurnSnapshot = {
  operationId: string
  botId: string
  finalProseText: string | null
  createdAt?: number
  revoked?: boolean
  error?: string
}

export type LegacyBotGroupMessageSnapshot = {
  id: string
  threadId?: string | null
  authorKind: 'owner' | 'bot' | 'other'
  text: string
  createdAt: number
  turns: readonly LegacyBotGroupTurnSnapshot[]
}

export type LegacyBotGroupRecord = {
  id: string
  name: string
  folderWorkspaceId: string | null
  sidebarOrder: number | null
  speaking: GroupSpeakingModeView
  members: readonly LegacyBotGroupMemberSnapshot[]
  messages: readonly LegacyBotGroupMessageSnapshot[]
}

export type LegacyImportMessageItem = {
  clientMessageId: ClientMessageId
  senderKind: 'person' | 'bot'
  senderBotId?: BotId
  kind: 'text' | 'bot_reply'
  body: string
  originalCreatedAt: string
}

/** Extracts main-room human posts and final Bot prose replies only (no side threads, no tool traces). */
export function extractLegacyMainRoomMessages(
  legacyGroupId: string,
  messages: readonly LegacyBotGroupMessageSnapshot[]
): LegacyImportMessageItem[] {
  const items: LegacyImportMessageItem[] = []
  for (const msg of messages) {
    // Strictly omit side threads.
    if (msg.threadId) {
      continue
    }
    const postText = msg.text.trim()
    if (msg.authorKind === 'owner' && postText) {
      items.push({
        clientMessageId: ClientMessageIdSchema.parse(
          deterministicUuidV5(LEGACY_MSG_NAMESPACE, `${legacyGroupId}:${msg.id}:post`)
        ),
        senderKind: 'person',
        kind: 'text',
        body: postText,
        originalCreatedAt: new Date(msg.createdAt).toISOString()
      })
    }
    for (const turn of msg.turns) {
      if (turn.revoked || turn.error !== undefined) {
        continue
      }
      const prose = turn.finalProseText?.trim()
      if (!prose) {
        continue
      }
      items.push({
        clientMessageId: ClientMessageIdSchema.parse(
          deterministicUuidV5(
            LEGACY_MSG_NAMESPACE,
            `${legacyGroupId}:${msg.id}:${turn.operationId}`
          )
        ),
        senderKind: 'bot',
        senderBotId: BotIdSchema.parse(turn.botId),
        kind: 'bot_reply',
        body: prose,
        originalCreatedAt: new Date(turn.createdAt ?? msg.createdAt).toISOString()
      })
    }
  }
  return items
}

export type LegacyMigrationResult = {
  legacyGroupId: string
  conversationId: ConversationId
  alreadyMigrated: boolean
  importedCount: number
  syncedToCloud: boolean
}

export async function migrateLegacyBotGroupOnce(args: {
  accountId: AccountId
  legacyGroup: LegacyBotGroupRecord
  store: ChatStoreSession
  client: ChatSyncClient | null
  withAuth: WithSyncAuth | null
  now?: () => number
}): Promise<LegacyMigrationResult> {
  const existingConvId = await args.store.getLegacyMigrationConversationId(args.legacyGroup.id)
  if (existingConvId) {
    return {
      legacyGroupId: args.legacyGroup.id,
      conversationId: existingConvId,
      alreadyMigrated: true,
      importedCount: 0,
      syncedToCloud: true
    }
  }

  const nowMs = (args.now ?? Date.now)()
  const nowIso = new Date(nowMs).toISOString()
  const clientOperationId = deterministicUuidV5(
    LEGACY_IMPORT_NAMESPACE,
    `${args.accountId}:${args.legacyGroup.id}`
  )
  const provisionalConvId = ConversationIdSchema.parse(
    deterministicUuidV5(LEGACY_IMPORT_NAMESPACE, `conv:${args.accountId}:${args.legacyGroup.id}`)
  )
  const botMemberInputs: GroupBotMemberInput[] = args.legacyGroup.members.map((m) => ({
    bot_id: BotIdSchema.parse(m.botId),
    mentionable_by: 'members',
    speaking_mode: m.speakingMode ?? 'conversation'
  }))
  const mainRoomItems = extractLegacyMainRoomMessages(
    args.legacyGroup.id,
    args.legacyGroup.messages
  )

  const createPayload = createGroupConversationBody({
    clientOperationId,
    conversationId: provisionalConvId,
    groupTitle: args.legacyGroup.name.trim() || 'Group',
    speakingMode: args.legacyGroup.speaking,
    origin: 'imported',
    expectHistoryImport: true,
    memberAccountIds: [],
    botMembers: botMemberInputs
  })

  await args.store.createPendingGroup({
    conversationId: provisionalConvId,
    clientOperationId,
    title: createPayload.group_title,
    speakingMode: args.legacyGroup.speaking,
    origin: 'imported',
    folderWorkspaceId: args.legacyGroup.folderWorkspaceId,
    sidebarOrder: args.legacyGroup.sidebarOrder,
    memberAccountIds: [],
    botMembers: args.legacyGroup.members.map((m) => ({
      botId: BotIdSchema.parse(m.botId),
      displayName: m.displayName,
      agentKind: m.agentKind,
      avatarSeed: m.avatarSeed ?? m.botId,
      speakingMode: m.speakingMode ?? 'conversation',
      sessionId: m.sessionId
    })),
    createdAt: nowIso,
    payloadJson: JSON.stringify(createPayload)
  })
  await args.store.recordLegacyMigration(args.legacyGroup.id, provisionalConvId, nowIso)

  let finalConvId = provisionalConvId
  let importedCount = 0
  let syncedToCloud = false

  if (args.client && args.withAuth) {
    try {
      const created = await args.withAuth((auth) =>
        args.client!.createGroupConversationRaw(auth, createPayload)
      )
      if (created.status === 'ok') {
        finalConvId = created.value.id
        await args.store.completePendingGroupCreate(provisionalConvId, created.value)

        const totalBatches = Math.max(1, Math.ceil(mainRoomItems.length / IMPORT_BATCH_SIZE))
        for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
          const slice = mainRoomItems.slice(
            batchIdx * IMPORT_BATCH_SIZE,
            (batchIdx + 1) * IMPORT_BATCH_SIZE
          )
          const finalize = batchIdx === totalBatches - 1
          const batchOpId = deterministicUuidV5(
            LEGACY_IMPORT_NAMESPACE,
            `import:${args.accountId}:${args.legacyGroup.id}:batch:${batchIdx}`
          )
          const res = await args.withAuth((auth) =>
            args.client!.importGroupHistory(auth, {
              conversationId: finalConvId,
              clientOperationId: batchOpId,
              finalize,
              messages: slice
            })
          )
          if (res.status === 'ok') {
            importedCount += res.value.imported_count
            await args.store.upsertGroupConversation(res.value.conversation)
          }
        }
        syncedToCloud = true
      }
    } catch {
      // Offline or transient error: group remains pending_create in local store and messages queue locally.
    }
  }

  if (!syncedToCloud) {
    for (const item of mainRoomItems) {
      await args.store.enqueueOutboxMessage({
        conversationId: finalConvId,
        clientId: item.clientMessageId,
        body: item.body,
        createdAt: item.originalCreatedAt,
        senderKind: item.senderKind,
        senderBotId: item.senderBotId ?? null,
        kind: item.kind,
        metadata: { imported: true, original_created_at: item.originalCreatedAt }
      })
      importedCount += 1
    }
  }

  return {
    legacyGroupId: args.legacyGroup.id,
    conversationId: finalConvId,
    alreadyMigrated: false,
    importedCount,
    syncedToCloud
  }
}
