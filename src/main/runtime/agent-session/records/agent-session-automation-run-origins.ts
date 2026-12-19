import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { JournalSqlDatabase } from '../../../native-chat/agent-session-journal/database/journal-sql-database'
import type { JournalAutomationRunOrigin } from '../../../native-chat/agent-session-journal/journal-automation-run-origins'

/** Caches opening-prompt automation-run origins read on the journal reader pool. */
export function createAutomationRunOriginCache(
  journalDatabase: Pick<JournalSqlDatabase, 'readers'>,
  getRecord: (sessionId: string) => AgentSessionRecord | undefined
) {
  const cache = new Map<string, JournalAutomationRunOrigin | null>()
  return {
    get: (sessionId: string): JournalAutomationRunOrigin | undefined =>
      cache.get(sessionId) ?? undefined,
    warm: async (sessionIds: readonly string[]): Promise<void> => {
      const missing = sessionIds.filter((id) => !cache.has(id))
      if (missing.length === 0) {
        return
      }
      const result = await journalDatabase.readers.database({
        kind: 'automation-run-origins',
        sessionIds: missing
      })
      if (result.kind !== 'automation-run-origins') {
        return
      }
      for (const id of missing) {
        const found = result.origins[id]
        if (found) {
          cache.set(id, found)
        } else {
          const record = getRecord(id)
          if (record && (record.lastTurn !== undefined || record.providerHandleChain.length > 0)) {
            cache.set(id, null)
          }
        }
      }
    }
  }
}
