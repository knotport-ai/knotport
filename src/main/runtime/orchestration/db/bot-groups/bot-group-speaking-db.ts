import { withBotGroupSpeaking } from '../../../../../shared/bots/bot-group-reply-mode'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { runBotGroupTransaction } from './bot-group-messages-db'

/** Rewrites each group saved before speaking modes once, with its reply mode as speaking. A
 *  record that has speaking is left as it is, and a damaged one is left for its reader to skip. */
export function rewriteBotGroupReplyModes(conn: OrchestrationDbConnection): void {
  const rows = conn.db
    .prepare(
      "SELECT id, record FROM bot_groups WHERE json_valid(record) AND json_type(record, '$.speaking') IS NULL"
    )
    .all()
  const write = conn.db.prepare('UPDATE bot_groups SET record = ? WHERE id = ?')
  runBotGroupTransaction.call(conn, () => {
    for (const row of rows) {
      write.run(JSON.stringify(withBotGroupSpeaking(JSON.parse(String(row.record)))), row.id)
    }
  })
}
