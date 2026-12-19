import type Database from '../../sqlite/sync-database'

export type JournalAutomationRunOrigin = { label?: string; title?: string }

/** Sessions whose opening prompt was started by an automation run (`origin: 'automation-run'`),
 *  preserving automation classification even after run history prunes or the automation is deleted. */
export function readAutomationRunOrigins(
  db: Database.Database,
  sessionIds: readonly string[]
): Record<string, JournalAutomationRunOrigin> {
  const origins: Record<string, JournalAutomationRunOrigin> = {}
  if (sessionIds.length === 0) {
    return origins
  }
  const selectFirstPrompt = db.prepare(`SELECT
    CASE WHEN json_valid(i.payload_json) THEN json_extract(i.payload_json,'$.body.origin') END AS origin,
    CASE WHEN json_valid(i.payload_json) THEN json_extract(i.payload_json,'$.body.automationRun.automation.name') END AS automation_name
    FROM journal_chat_state c
    JOIN journal_items i ON i.session_id=c.session_id AND i.epoch=c.epoch
    WHERE c.session_id=? AND c.epoch IS NOT NULL AND i.hidden=0 AND i.prompt=1
    ORDER BY i.sequence ASC, i.sequence_index ASC, i.ordinal ASC LIMIT 1`)
  const selectFirstSubmission = db.prepare(`SELECT
    CASE WHEN json_valid(s.admission_body_json) THEN json_extract(s.admission_body_json,'$.origin') END AS origin,
    CASE WHEN json_valid(s.admission_body_json) THEN json_extract(s.admission_body_json,'$.automationRun.automation.name') END AS automation_name
    FROM journal_chat_state c
    JOIN journal_submission_attempts s ON s.session_id=c.session_id AND s.epoch=c.epoch
    WHERE c.session_id=? AND c.epoch IS NOT NULL
    ORDER BY s.ordinal ASC LIMIT 1`)
  for (const sessionId of sessionIds) {
    const row = selectFirstPrompt.get(sessionId) ?? selectFirstSubmission.get(sessionId)
    if (row && row.origin === 'automation-run') {
      const name =
        typeof row.automation_name === 'string' && row.automation_name
          ? row.automation_name
          : undefined
      origins[sessionId] = name ? { label: name, title: name } : {}
    }
  }
  return origins
}
