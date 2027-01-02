import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { otherMailReadSince } from '../bot-requests/owner-report-other-mail'
import { pruneOwnerWorkerReports } from '../bot-requests/owner-worker-report-retention'
import {
  ownerReportTellingsSince,
  recordOwnerReportTellings
} from '../bot-requests/owner-worker-reports'
import { OrchestrationDb } from '../orchestration-db'

it('keeps what bots said their replies tell, once a turn, in a database from before they could', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'knotport-owner-reports-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'orchestration.db')
  new OrchestrationDb(file).close()
  const older = new Database(file)
  older.exec('DROP TABLE owner_report_tellings')
  older.exec('DROP TABLE owner_report_other_mail')
  older.exec(`INSERT INTO owner_worker_reports (message_id, dispatch_id, session_id, state, arrived_at, due_at)
    VALUES ('msg_old', 'ctx_old', 'chat', 'waiting', 1, 2)`)
  older.close()

  const db = new OrchestrationDb(file)
  onTestFinished(() => db.close())
  expect(otherMailReadSince(db, 'chat', 0)).toEqual([])
  recordOwnerReportTellings(db, ['msg_old'], 'turn-1', 5)
  recordOwnerReportTellings(db, ['msg_old'], 'turn-1', 6)
  recordOwnerReportTellings(db, ['msg_old'], 'turn-2', 7)
  const of = (turn_item_id: string, told_at: number) => ({
    message_id: 'msg_old',
    session_id: 'chat',
    turn_item_id,
    told_at
  })
  expect(ownerReportTellingsSince(db, 0)).toEqual([of('turn-1', 6), of('turn-2', 7)])
  expect(ownerReportTellingsSince(db, 7)).toEqual([of('turn-2', 7)])

  // Forgotten with the report.
  db.db.exec("UPDATE owner_worker_reports SET state = 'told', settled_at = 8")
  pruneOwnerWorkerReports(db)
  expect(db.db.prepare('SELECT COUNT(*) AS n FROM owner_report_tellings').get()?.n).toBe(0)
})
