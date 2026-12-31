import type Database from '../../sqlite/sync-database'
import { journalContextEpoch } from './context-epochs/journal-context-epoch'
import type { JournalSqlScope } from './journal-sql-scope'

/** What a chat's history can only be added to under. A rewind within a cleared context keeps the public
 *  epoch, as readers that follow the chat are told what it removed; one that comes back later with a
 *  cursor is told by `revision`, the sequence of the last rewind (0: none). */
export type JournalHistoryRevision = { epoch: string; revision: number }

export function readJournalDomainHistoryRevision(scope: JournalSqlScope): JournalHistoryRevision {
  const head = scope.db
    .prepare(`SELECT context_boundary,rewound_sequence FROM journal_chat_state
      WHERE session_id=? AND epoch=?`)
    .get(...scope.prefix)!
  scope.examined(head)
  return {
    epoch: journalContextEpoch(scope.epoch, Number(head.context_boundary)),
    revision: Number(head.rewound_sequence ?? 0)
  }
}

export function markJournalDomainRewound(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  sequence: number
): void {
  db.prepare('UPDATE journal_chat_state SET rewound_sequence=? WHERE session_id=? AND epoch=?').run(
    sequence,
    target.sessionId,
    target.epoch
  )
}
