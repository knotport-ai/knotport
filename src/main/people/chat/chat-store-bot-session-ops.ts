// SQLite helpers for `group_bot_session_binding` and `legacy_bot_group_migration`.
import {
  ConversationIdSchema,
  type BotId,
  type ConversationId
} from '../../../shared/conversations/chat-view'
import type SyncDatabase from '../../sqlite/sync-database'

export function getBotSessionBindingInDb(
  db: SyncDatabase,
  convId: ConversationId,
  botId: BotId
): string | null {
  const row = db
    .prepare('SELECT session_id FROM group_bot_session_binding WHERE conv_id = ? AND bot_id = ?')
    .get(convId, botId)
  return row ? String(row.session_id) : null
}

export function setBotSessionBindingInDb(
  db: SyncDatabase,
  convId: ConversationId,
  botId: BotId,
  sessionId: string
): void {
  db.prepare(
    'INSERT OR REPLACE INTO group_bot_session_binding (conv_id, bot_id, session_id) VALUES (?, ?, ?)'
  ).run(convId, botId, sessionId)
}

export function listBotSessionIdsByConversationInDb(
  db: SyncDatabase
): Partial<Record<ConversationId, string[]>> {
  const rows = db
    .prepare(
      'SELECT conv_id, session_id FROM group_bot_session_binding ORDER BY conv_id ASC, bot_id ASC'
    )
    .all()
  const byConversation: Partial<Record<ConversationId, string[]>> = {}
  for (const row of rows) {
    const parsedConv = ConversationIdSchema.safeParse(String(row.conv_id ?? ''))
    const sessionId = typeof row.session_id === 'string' ? row.session_id.trim() : ''
    if (!parsedConv.success || !sessionId) {
      continue
    }
    const existing = byConversation[parsedConv.data]
    if (!existing) {
      byConversation[parsedConv.data] = [sessionId]
    } else if (!existing.includes(sessionId)) {
      existing.push(sessionId)
    }
  }
  return byConversation
}

export function getLegacyMigrationConversationIdInDb(
  db: SyncDatabase,
  legacyGroupId: string
): ConversationId | null {
  const row = db
    .prepare('SELECT conversation_id FROM legacy_bot_group_migration WHERE legacy_group_id = ?')
    .get(legacyGroupId)
  return row ? ConversationIdSchema.parse(String(row.conversation_id)) : null
}

export function recordLegacyMigrationInDb(
  db: SyncDatabase,
  legacyGroupId: string,
  conversationId: ConversationId,
  migratedAt: string
): void {
  db.prepare(
    `INSERT OR IGNORE INTO legacy_bot_group_migration (legacy_group_id, conversation_id, migrated_at)
     VALUES (?, ?, ?)`
  ).run(legacyGroupId, conversationId, migratedAt)
}
