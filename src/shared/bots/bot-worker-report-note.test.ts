import { expect, it } from 'vitest'
import {
  readWorkerReportNote,
  WORKER_REPORT_NOTE_MAX_CHARS,
  workerReportNoteBody,
  workerReportNoteOf,
  type WorkerReportNote
} from './bot-worker-report-note'

const NOTE: WorkerReportNote = {
  messageId: 'msg_1',
  worker: 'Check the paper',
  agent: 'codex',
  outcome: 'finished',
  report: '  Two sections are too long.  ',
  at: 5
}

it('reads back as it was written, and as plain words on an older client', () => {
  const body = workerReportNoteBody(NOTE)
  expect(workerReportNoteOf(body)).toEqual({ ...NOTE, report: 'Two sections are too long.' })
  expect(body.text).toBe('Report from Check the paper · finished\n\nTwo sections are too long.')
  const failed = workerReportNoteBody({ ...NOTE, outcome: 'couldNotFinish' })
  expect(failed.text).toContain("Check the paper · couldn't finish")
})

it('cuts a very long report and says so', () => {
  const { workerReport } = workerReportNoteBody({ ...NOTE, report: 'x'.repeat(20_000) })
  expect(workerReport.report).toHaveLength(WORKER_REPORT_NOTE_MAX_CHARS)
  expect(workerReport.report.endsWith('…')).toBe(true)
})

it('keeps the file of a long report under as much of its words as fit, and says it was cut', () => {
  const path = '/work/papers/report.md'
  const body = workerReportNoteBody({ ...NOTE, report: '文😀'.repeat(3_000), path })
  const { report } = body.workerReport
  expect(report.length).toBeLessThanOrEqual(WORKER_REPORT_NOTE_MAX_CHARS)
  expect(report.length).toBeGreaterThan(WORKER_REPORT_NOTE_MAX_CHARS - 4)
  expect(report).toMatch(/[文😀]…\n\n`\/work\/papers\/report\.md`$/u)
  expect(body.text.endsWith(report)).toBe(true)
  expect(workerReportNoteOf(JSON.parse(JSON.stringify(body)))).toMatchObject({ cut: true })
})

it('says nothing was cut while the words and their file fit', () => {
  const path = '/r.md'
  const fits = WORKER_REPORT_NOTE_MAX_CHARS - '\n\n`/r.md`'.length
  const whole = workerReportNoteBody({ ...NOTE, report: 'x'.repeat(fits), path }).workerReport
  expect(whole.report).toBe(`${'x'.repeat(fits)}\n\n\`/r.md\``)
  expect(whole).not.toHaveProperty('cut')
  const over = workerReportNoteBody({ ...NOTE, report: 'x'.repeat(fits + 1), path }).workerReport
  expect(over).toMatchObject({ cut: true, report: `${'x'.repeat(fits - 1)}…\n\n\`/r.md\`` })
  // What no system takes for a path never pushes the words out.
  const absurd = workerReportNoteBody({ ...NOTE, path: 'p'.repeat(9_000) }).workerReport
  expect(absurd.report).toBe('Two sections are too long.')
})

it('is null for anything that is not one', () => {
  expect(workerReportNoteOf({ kind: 'status', text: 'Connected' })).toBeNull()
  for (const broken of [null, 'x', {}, { ...NOTE, outcome: 'later' }, { ...NOTE, report: 3 }]) {
    expect(readWorkerReportNote(broken)).toBeNull()
  }
})
