// Suggestion, task, and notification table queries for the account-isolated Private Copilot store.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type {
  PrivateCopilotNotification,
  PrivateCopilotSuggestion,
  PrivateCopilotSuggestionStatus,
  PrivateCopilotTask,
  PrivateCopilotTaskStatus
} from '../../../shared/conversations/private-copilot'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  mapNotificationRow,
  mapSuggestionRow,
  mapTaskRow
} from './private-copilot-store-rows'

export class PrivateCopilotStoreRecords {
  constructor(protected readonly db: SyncDatabase) {}

  insertSuggestionIfNew(suggestion: PrivateCopilotSuggestion): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO private_suggestions (
          id, conversation_id, conversation_kind, source_message_key,
          source_server_id, source_client_id, source_server_seq,
          source_sender_id, source_sender_name, source_excerpt, source_link,
          title, summary, evidence, suggested_scope, draft_reply,
          status, estimated_cost_micro_usd, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        suggestion.id,
        suggestion.conversationId,
        suggestion.conversationKind,
        suggestion.sourceMessageKey,
        suggestion.sourceServerId,
        suggestion.sourceClientId,
        suggestion.sourceServerSeq,
        suggestion.sourceSenderId,
        suggestion.sourceSenderName,
        suggestion.sourceExcerpt,
        suggestion.sourceLink,
        suggestion.title,
        suggestion.summary,
        suggestion.evidence,
        suggestion.suggestedScope,
        suggestion.draftReply,
        suggestion.status,
        suggestion.estimatedCostMicroUsd,
        suggestion.createdAtMs,
        suggestion.updatedAtMs
      )
    return Number(result.changes) > 0
  }

  getSuggestion(
    conversationId: ConversationId,
    suggestionId: string
  ): PrivateCopilotSuggestion | null {
    const row = this.db
      .prepare('SELECT * FROM private_suggestions WHERE conversation_id = ? AND id = ?')
      .get(conversationId, suggestionId)
    return row ? mapSuggestionRow(row) : null
  }

  listSuggestions(conversationId: ConversationId, limit = 50): PrivateCopilotSuggestion[] {
    return this.db
      .prepare(
        `SELECT * FROM private_suggestions
         WHERE conversation_id = ? AND status != 'dismissed'
         ORDER BY created_at_ms DESC LIMIT ?`
      )
      .all(conversationId, limit)
      .map(mapSuggestionRow)
  }

  updateSuggestionStatus(
    conversationId: ConversationId,
    suggestionId: string,
    status: PrivateCopilotSuggestionStatus,
    nowMs: number
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE private_suggestions SET status = ?, updated_at_ms = ?
         WHERE conversation_id = ? AND id = ?`
      )
      .run(status, nowMs, conversationId, suggestionId)
    return Number(result.changes) > 0
  }

  dismissAllPendingSuggestions(conversationId: ConversationId, nowMs: number): number {
    const result = this.db
      .prepare(
        `UPDATE private_suggestions SET status = 'dismissed', updated_at_ms = ?
         WHERE conversation_id = ? AND status = 'pending'`
      )
      .run(nowMs, conversationId)
    return Number(result.changes)
  }

  getTaskBySourceMessage(
    conversationId: ConversationId,
    sourceMessageKey: string
  ): PrivateCopilotTask | null {
    const row = this.db
      .prepare('SELECT * FROM private_tasks WHERE conversation_id = ? AND source_message_key = ?')
      .get(conversationId, sourceMessageKey)
    return row ? mapTaskRow(row) : null
  }

  getTask(conversationId: ConversationId, taskId: string): PrivateCopilotTask | null {
    const row = this.db
      .prepare('SELECT * FROM private_tasks WHERE conversation_id = ? AND id = ?')
      .get(conversationId, taskId)
    return row ? mapTaskRow(row) : null
  }

  insertTaskIfNew(task: PrivateCopilotTask): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO private_tasks (
          id, conversation_id, conversation_kind, suggestion_id,
          source_message_key, source_link, source_client_id, bot_item_uid,
          target_bot_id, target_bot_name, delegated_session_id,
          provider_agent, provider_model, title, scope, status,
          progress_note, result_summary, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        task.id,
        task.conversationId,
        task.conversationKind,
        task.suggestionId,
        task.sourceMessageKey,
        task.sourceLink,
        task.sourceClientId,
        task.botItemUid,
        task.targetBotId,
        task.targetBotName,
        task.delegatedSessionId,
        task.providerAgent,
        task.providerModel,
        task.title,
        task.scope,
        task.status,
        task.progressNote,
        task.resultSummary,
        task.createdAtMs,
        task.updatedAtMs
      )
    return Number(result.changes) > 0
  }

  listTasks(conversationId: ConversationId, limit = 50): PrivateCopilotTask[] {
    return this.db
      .prepare(
        `SELECT * FROM private_tasks
         WHERE conversation_id = ?
         ORDER BY updated_at_ms DESC LIMIT ?`
      )
      .all(conversationId, limit)
      .map(mapTaskRow)
  }

  updateTaskStatus(
    conversationId: ConversationId,
    taskId: string,
    patch: {
      status: PrivateCopilotTaskStatus
      progressNote?: string | null
      resultSummary?: string | null
    },
    nowMs: number
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE private_tasks
         SET status = ?,
             progress_note = COALESCE(?, progress_note),
             result_summary = COALESCE(?, result_summary),
             updated_at_ms = ?
         WHERE conversation_id = ? AND id = ?`
      )
      .run(
        patch.status,
        patch.progressNote ?? null,
        patch.resultSummary ?? null,
        nowMs,
        conversationId,
        taskId
      )
    return Number(result.changes) > 0
  }

  insertNotification(notification: PrivateCopilotNotification): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO private_notifications (
          id, conversation_id, kind, title, body, source_link, created_at_ms, read_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        notification.id,
        notification.conversationId,
        notification.kind,
        notification.title,
        notification.body,
        notification.sourceLink,
        notification.createdAtMs,
        notification.readAtMs
      )
  }

  listNotifications(conversationId: ConversationId, limit = 25): PrivateCopilotNotification[] {
    return this.db
      .prepare(
        `SELECT * FROM private_notifications
         WHERE conversation_id = ?
         ORDER BY created_at_ms DESC LIMIT ?`
      )
      .all(conversationId, limit)
      .map(mapNotificationRow)
  }

  markNotificationsRead(conversationId: ConversationId, nowMs: number): boolean {
    const result = this.db
      .prepare(
        `UPDATE private_notifications SET read_at_ms = ?
         WHERE conversation_id = ? AND read_at_ms IS NULL`
      )
      .run(nowMs, conversationId)
    return Number(result.changes) > 0
  }
}
