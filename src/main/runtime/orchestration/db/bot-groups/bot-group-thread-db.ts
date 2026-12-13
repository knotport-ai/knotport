import type { BotGroup } from '../../../../../shared/bots/bot-group'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { runBotGroupTransaction } from './bot-group-messages-db'

export function deleteBotGroup(this: OrchestrationDbConnection, groupId: string): void {
  const ofGroup = 'SELECT id FROM bot_group_messages WHERE group_id = ?'
  const ops = `SELECT operation_id FROM bot_group_operations WHERE message_id IN (${ofGroup})`
  runBotGroupTransaction.call(this, () => {
    for (const statement of [
      `DELETE FROM bot_group_worker_operations WHERE operation_id IN (${ops})`,
      `DELETE FROM bot_group_peer_mail_operations WHERE operation_id IN (${ops})`,
      `DELETE FROM bot_group_operations WHERE message_id IN (${ofGroup})`,
      `DELETE FROM bot_group_remote_asks WHERE message_id IN (${ofGroup})`,
      'DELETE FROM bot_group_pending WHERE group_id = ?',
      'DELETE FROM bot_group_messages WHERE group_id = ?',
      'DELETE FROM bot_group_sidebar WHERE group_id = ?',
      'DELETE FROM bot_groups WHERE id = ?'
    ]) {
      this.db.prepare(statement).run(groupId)
    }
  })
}

export function deleteBotGroupThread(
  this: OrchestrationDbConnection,
  groupId: string,
  threadId: string,
  group: BotGroup
): void {
  const ofThread = `SELECT id FROM bot_group_messages WHERE group_id = ? AND coalesce(json_extract(record, '$.threadId'), '') = ?`
  const ops = `SELECT operation_id FROM bot_group_operations WHERE message_id IN (${ofThread})`
  runBotGroupTransaction.call(this, () => {
    this.db
      .prepare(
        'INSERT INTO bot_groups(id, record) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET record = excluded.record'
      )
      .run(group.id, JSON.stringify({ ...group, remoteMembers: group.remoteMembers ?? [] }))
    for (const statement of [
      `DELETE FROM bot_group_worker_operations WHERE operation_id IN (${ops})`,
      `DELETE FROM bot_group_peer_mail_operations WHERE operation_id IN (${ops})`,
      `DELETE FROM bot_group_pending WHERE operation_id IN (${ops})`,
      `DELETE FROM bot_group_operations WHERE message_id IN (${ofThread})`,
      'DELETE FROM bot_group_reply_intents WHERE group_id = ? AND thread_id = ?',
      'DELETE FROM bot_group_reply_anchor_frontier WHERE group_id = ? AND thread_id = ?',
      `DELETE FROM bot_group_messages WHERE group_id = ? AND coalesce(json_extract(record, '$.threadId'), '') = ?`
    ]) {
      this.db.prepare(statement).run(groupId, threadId)
    }
  })
}
