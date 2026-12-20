import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FRICTION_KINDS,
  decodeFrictionCursor,
  isFrictionKind,
  parseFrictionSince,
  type FrictionCursor
} from '../../../../../shared/harness/friction-report'
import { OrchestrationDb } from '../orchestration-db'
import * as frictionStore from './friction-report-store'
import { listFrictionReports, recordFrictionReport } from './friction-report-store'

// Labels agents tried before the kind was open (first guesses, then retries), plus spelling variants.
const FIELD_LABELS = [
  'cli',
  'wrong-state',
  'confusing-output',
  'confusing-command',
  'unsupported',
  'unavailable-command',
  'stale-state',
  'unsupported-command',
  'bug',
  'other',
  'missing-signal',
  'truncated-output',
  'prompt-contradiction',
  'Wrong_State',
  'Confusing Output',
  'TRUNCATED_OUTPUT',
  'a label far longer than the forty characters kept'
] as const

const BASE_MS = Date.parse('2026-12-18T12:00:00.000Z')
const openDbs: OrchestrationDb[] = []
const tempDirs: string[] = []

afterEach(() => {
  for (const db of openDbs.splice(0)) {
    db.close()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function newDb(dbPath: (string & {}) | ':memory:' = ':memory:'): OrchestrationDb {
  const db = new OrchestrationDb(dbPath)
  openDbs.push(db)
  return db
}

describe('friction_reports SQLite store', () => {
  it('writes and lists all friction kinds with nullable metadata and normalizes optional fields', () => {
    const db = newDb()

    for (let index = 0; index < FRICTION_KINDS.length; index++) {
      const kind = FRICTION_KINDS[index]!
      const saved = recordFrictionReport(
        db,
        {
          kind,
          whereRef: `  knotport test-${kind}  `,
          note: `  Observed ${kind} friction  `,
          taskId: index === 0 ? 'task_1' : null,
          dispatchId: index === 0 ? 'ctx_1' : undefined,
          agent: index === 0 ? 'codex' : '',
          harnessProfile: index === 0 ? 'frontier-native' : 'invalid-optional-value'
        },
        BASE_MS + index * 1000
      )
      expect(saved.id).toMatch(/^[0-9a-f-]{36}$/)
      expect(saved.where_ref).toBe(`knotport test-${kind}`)
      expect(saved.note).toBe(`Observed ${kind} friction`)
      if (index === 0) {
        expect(saved.task_id).toBe('task_1')
        expect(saved.dispatch_id).toBe('ctx_1')
        expect(saved.agent).toBe('codex')
        expect(saved.harness_profile).toBe('frontier-native')
      } else {
        expect(saved.task_id).toBeNull()
        expect(saved.dispatch_id).toBeNull()
        expect(saved.agent).toBeNull()
        expect(saved.harness_profile).toBeNull()
      }
    }

    const listed = listFrictionReports(db)
    expect(listed.count).toBe(FRICTION_KINDS.length)
    expect(listed.hasMore).toBe(false)
    expect(listed.nextCursor).toBeNull()
    expect(listed.reports.map((report) => report.kind)).toEqual(FRICTION_KINDS.toReversed())
  })

  it('filters by --since (ISO and duration) and --kind, and paginates deterministically with --limit', () => {
    const db = newDb()

    // Two rows at identical timestamp to verify deterministic id DESC tie-breaking across pages.
    recordFrictionReport(
      db,
      {
        id: '00000000-0000-4000-8000-000000000001',
        kind: 'missing-signal',
        whereRef: 'cmd-1',
        note: 'n1'
      },
      BASE_MS - 3 * 3_600_000
    )
    recordFrictionReport(
      db,
      {
        id: '00000000-0000-4000-8000-000000000002',
        kind: 'tool-overlap',
        whereRef: 'cmd-2',
        note: 'n2'
      },
      BASE_MS - 2 * 3_600_000
    )
    recordFrictionReport(
      db,
      {
        id: '00000000-0000-4000-8000-000000000003',
        kind: 'missing-signal',
        whereRef: 'cmd-3',
        note: 'n3'
      },
      BASE_MS - 1 * 3_600_000
    )
    recordFrictionReport(
      db,
      {
        id: '00000000-0000-4000-8000-000000000004',
        kind: 'missing-signal',
        whereRef: 'cmd-4',
        note: 'n4'
      },
      BASE_MS - 1 * 3_600_000
    )
    recordFrictionReport(
      db,
      {
        id: '00000000-0000-4000-8000-000000000005',
        kind: 'missing-signal',
        whereRef: 'cmd-5',
        note: 'n5'
      },
      BASE_MS
    )

    const since90m = parseFrictionSince('90m', BASE_MS)
    expect(since90m).toBe('2026-12-18T10:30:00.000Z')
    expect(parseFrictionSince('2026-12-18T11:00:00Z', BASE_MS)).toBe('2026-12-18T11:00:00.000Z')
    expect(parseFrictionSince('2026-02-31', BASE_MS)).toBeNull()
    expect(parseFrictionSince('0m', BASE_MS)).toBeNull()
    expect(parseFrictionSince('not-a-date', BASE_MS)).toBeNull()

    const page1 = listFrictionReports(db, {
      sinceIso: since90m!,
      kind: 'missing-signal',
      limit: 2
    })
    expect(page1.reports.map((report) => report.where_ref)).toEqual(['cmd-5', 'cmd-4'])
    expect(page1.count).toBe(2)
    expect(page1.hasMore).toBe(true)
    expect(page1.nextCursor).not.toBeNull()

    const page2 = listFrictionReports(db, {
      sinceIso: since90m!,
      kind: 'missing-signal',
      limit: 2,
      cursor: decodeFrictionCursor(page1.nextCursor!)!
    })
    expect(page2.reports.map((report) => report.where_ref)).toEqual(['cmd-3'])
    expect(page2.count).toBe(1)
    expect(page2.hasMore).toBe(false)
    expect(page2.nextCursor).toBeNull()

    // Full pagination without kind filter walks every row once.
    const seen: string[] = []
    let cursor: FrictionCursor | undefined
    for (let page = 0; page < 10; page++) {
      const next = listFrictionReports(db, { limit: 2, cursor })
      seen.push(...next.reports.map((report) => report.where_ref))
      if (!next.hasMore || !next.nextCursor) {
        break
      }
      cursor = decodeFrictionCursor(next.nextCursor) ?? undefined
    }
    expect(seen).toEqual(['cmd-5', 'cmd-4', 'cmd-3', 'cmd-2', 'cmd-1'])
  })

  it('uses dedicated indexes for time-only and kind+time queries', () => {
    const db = newDb()

    const planAll = db.db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, created_at FROM friction_reports
          WHERE created_at >= ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?`
      )
      .all('2026-12-18T00:00:00.000Z', 20)
      .map((row) => String(row.detail))
      .join('\n')
    expect(planAll).toContain('idx_friction_reports_created_at')
    expect(planAll).not.toContain('USE TEMP B-TREE')

    const planKind = db.db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, created_at FROM friction_reports
          WHERE kind = ? AND created_at >= ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?`
      )
      .all('truncated-output', '2026-12-18T00:00:00.000Z', 20)
      .map((row) => String(row.detail))
      .join('\n')
    expect(planKind).toContain('idx_friction_reports_kind_created_at')
    expect(planKind).not.toContain('USE TEMP B-TREE')
  })

  it('records every field label, keeping the raw label and severity', () => {
    const db = newDb()
    FIELD_LABELS.forEach((label, index) => {
      recordFrictionReport(
        db,
        { kind: label, severity: index % 2 === 0 ? 'slowed' : 'whatever', note: `note ${index}` },
        BASE_MS + index * 1000
      )
    })

    const listed = listFrictionReports(db, { limit: 100 })
    expect(listed.count).toBe(FIELD_LABELS.length)
    const byNote = new Map(listed.reports.map((report) => [report.note, report]))
    FIELD_LABELS.forEach((label, index) => {
      const report = byNote.get(`note ${index}`)
      expect(report?.severity).toBe(index % 2 === 0 ? 'slowed' : null)
      expect(report?.where_ref).toBe('')
      const canonical = label.toLowerCase().replace(/[\s_]+/g, '-')
      if (isFrictionKind(canonical)) {
        expect(report?.kind).toBe(canonical)
        expect(report?.kindRaw).toBe(label === canonical ? null : label)
      } else {
        expect(report?.kind).toBe('other')
        expect(report?.kindRaw).toBe(label.slice(0, 40).trim())
      }
    })
    expect(listFrictionReports(db, { kind: 'unsupported-command' }).count).toBe(1)
    // Raw labels match without case: each finds only its own spelling.
    expect(listFrictionReports(db, { kind: 'wrong_state' }).reports[0]?.kindRaw).toBe('Wrong_State')
    expect(listFrictionReports(db, { kind: 'Wrong-State' }).reports[0]?.kindRaw).toBe('wrong-state')
    expect(listFrictionReports(db, { kind: 'truncated-output' }).count).toBe(2)
  })

  it('adds kind_raw and severity in place to a table made before them, keeping its rows', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'friction-store-'))
    tempDirs.push(dir)
    const dbFile = path.join(dir, 'orchestration.db')

    const legacy = newDb(dbFile)
    legacy.db.exec('ALTER TABLE friction_reports DROP COLUMN kind_raw')
    legacy.db.exec('ALTER TABLE friction_reports DROP COLUMN severity')
    legacy.db
      .prepare(
        `INSERT INTO friction_reports (id, created_at, kind, where_ref, note)
         VALUES ('legacy-1', '2026-12-17T00:00:00.000Z', 'missing-signal', 'knotport check', 'old')`
      )
      .run()
    legacy.close()
    openDbs.pop()

    const reopened = newDb(dbFile)
    recordFrictionReport(reopened, { kind: 'cli', severity: 'noticed', note: 'new' }, BASE_MS)
    // Opening again finds the columns present and leaves them alone.
    reopened.close()
    openDbs.pop()
    const again = newDb(dbFile)
    expect(
      listFrictionReports(again).reports.map((report) => [
        report.id === 'legacy-1' ? 'legacy-1' : 'new',
        report.kind,
        report.kindRaw,
        report.severity
      ])
    ).toEqual([
      ['new', 'other', 'cli', 'noticed'],
      ['legacy-1', 'missing-signal', null, null]
    ])
  })

  it('stays append-only: new reports never change earlier rows, and the store has no update or delete', () => {
    const db = newDb()
    const earlier = FIELD_LABELS.slice(0, 5).map((label, index) =>
      recordFrictionReport(db, { kind: label, note: `first ${index}` }, BASE_MS + index)
    )
    const snapshot = listFrictionReports(db, { limit: 100 }).reports
    for (let index = 0; index < 20; index++) {
      recordFrictionReport(db, { kind: 'other', note: `later ${index}` }, BASE_MS + 100 + index)
    }
    const after = listFrictionReports(db, { limit: 100 }).reports
    for (const report of snapshot) {
      expect(after).toContainEqual(report)
    }
    expect(after).toHaveLength(earlier.length + 20)
    expect(
      Object.keys(frictionStore).filter((name) => /update|delete|remove|clear/i.test(name))
    ).toEqual([])
  })

  it('persists across database reopen and survives orchestration task/all resets', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'friction-store-'))
    tempDirs.push(dir)
    const dbFile = path.join(dir, 'orchestration.db')

    const first = newDb(dbFile)
    const recorded = recordFrictionReport(
      first,
      {
        kind: 'false-refusal',
        whereRef: 'knotport orchestration send',
        note: 'Refused valid local worker report',
        taskId: 'task_keep',
        dispatchId: 'ctx_keep'
      },
      BASE_MS
    )
    first.resetTasks()
    first.resetAll()
    first.close()
    openDbs.pop()

    const reopened = newDb(dbFile)
    const listed = listFrictionReports(reopened)
    expect(listed.reports).toEqual([recorded])
  })
})
