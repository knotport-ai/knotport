// A worker's own report in the chat of the bot that started it: posted by Knotport when that bot read the
// report and, asked once more, still told its owner nothing. Older clients paint its `text` as a plain line.
import type {
  AgentJournalItemBody,
  AgentJournalPlainStatusItem
} from '../agent-session/journal/agent-session-journal-types'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const WORKER_REPORT_NOTE_PRESENTATION = 'worker-report'

export type WorkerReportNote = {
  /** The mail the report came in. */
  messageId: string
  /** The worker, as its rows name it. */
  worker: string
  /** Its agent, for the row's icon. */
  agent?: string
  outcome: 'finished' | 'couldNotFinish'
  report: string
  /** Its words were longer than the chat's row holds. */
  cut?: true
  at: number
}

export const WORKER_REPORT_NOTE_COPY = {
  lead: 'Report from',
  finished: 'finished',
  couldNotFinish: "couldn't finish"
} as const

/** The words of a longer report end with "…", above the file it was written to. */
export const WORKER_REPORT_NOTE_MAX_CHARS = 8_000
/** The longest path a system takes; anything longer names no file. */
const MAX_PATH_CHARS = 4_096

export const workerReportNoteClientMessageId = (messageId: string): string =>
  `worker-report:${messageId}`

export type WorkerReportNoteItem = AgentJournalPlainStatusItem & { workerReport: WorkerReportNote }

/** `path` is the file the report was written to: it is always whole, however much of the words fit. */
export function workerReportNoteBody({
  path,
  ...note
}: Omit<WorkerReportNote, 'cut'> & { path?: string }): WorkerReportNoteItem {
  const whole = note.report.trim()
  const file = path && path.length <= MAX_PATH_CHARS ? `\`${path}\`` : ''
  const room = WORKER_REPORT_NOTE_MAX_CHARS - (file ? file.length + '\n\n'.length : 0)
  const isCut = whole.length > room
  const words = isCut ? `${sliceAtCodeUnitLimit(whole, room - 1).trimEnd()}…` : whole
  const report = [words, file].filter(Boolean).join('\n\n')
  return {
    kind: 'status',
    text: `${WORKER_REPORT_NOTE_COPY.lead} ${note.worker} · ${WORKER_REPORT_NOTE_COPY[note.outcome]}\n\n${report}`,
    presentation: WORKER_REPORT_NOTE_PRESENTATION,
    workerReport: { ...note, report, ...(isCut ? { cut: true } : {}) }
  }
}

/** The note on a journal item, or null when it carries none. */
export function workerReportNoteOf(body: AgentJournalItemBody): WorkerReportNote | null {
  return 'workerReport' in body ? readWorkerReportNote(body.workerReport) : null
}

/** A note as a newer host wrote it, or null for anything that isn't one. */
export function readWorkerReportNote(value: unknown): WorkerReportNote | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const note: Record<string, unknown> = { ...value }
  const { messageId, worker, agent, outcome, report, cut, at } = note
  if (
    typeof messageId !== 'string' ||
    typeof worker !== 'string' ||
    typeof report !== 'string' ||
    typeof at !== 'number' ||
    (outcome !== 'finished' && outcome !== 'couldNotFinish')
  ) {
    return null
  }
  return {
    messageId,
    worker,
    ...(typeof agent === 'string' ? { agent } : {}),
    outcome,
    report,
    ...(cut === true ? { cut } : {}),
    at
  }
}
