// Optional completion criteria, pacing and stop-avoidance lines for the worker dispatch preamble.
import {
  harnessProfileKnobs,
  type HarnessPacing,
  type HarnessProfile
} from '../../../../../shared/harness/harness-profile'

export const WORKER_DISPATCH_PREAMBLE_MAX_BYTES = 2_500

export type WorkerDispatchCriteria = {
  doneMeans?: string | null
  checks?: readonly string[] | null
  pacing?: HarnessPacing | null
  stopsToAvoid?: string | null
  taskSpec?: string
  harnessProfile?: HarnessProfile | null
}

/** One-line pacing guidance for the worker preamble. */
export function formatPacingSentence(pacing: HarnessPacing | null | undefined): string | null {
  if (pacing === 'quick') {
    return 'Finish quickly: report as soon as the done-means hold.'
  }
  if (pacing === 'thorough') {
    return 'Use the time: check thoroughly before reporting.'
  }
  return null
}

/** Extracts an inline `Stops to avoid:` line from a task spec when not passed separately. */
export function extractStopsToAvoid(taskSpec: string | undefined): string | null {
  if (!taskSpec) {
    return null
  }
  const match = /^Stops to avoid:\s*(.+)$/im.exec(taskSpec)
  const value = match?.[1]?.trim()
  return value ? value : null
}

function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Compact lines appended inside the dispatch header before the task spec. */
export function formatWorkerDispatchCriteria(criteria: WorkerDispatchCriteria): string {
  const lines: string[] = []
  const pacingLine = formatPacingSentence(criteria.pacing)
  if (pacingLine) {
    lines.push(pacingLine)
  }
  const stops = criteria.stopsToAvoid?.trim() || extractStopsToAvoid(criteria.taskSpec)
  if (stops) {
    lines.push(`Stops to avoid: ${singleLine(stops)}`)
  }
  const doneMeans = criteria.doneMeans?.trim()
  if (doneMeans) {
    lines.push(`Done means: ${singleLine(doneMeans)}`)
  }
  const checks = (criteria.checks ?? []).map((entry) => singleLine(entry)).filter(Boolean)
  if (checks.length > 0) {
    const mode = harnessProfileKnobs(criteria.harnessProfile).verificationMode
    const suffix = mode === 'checklist' ? ' (report commands and exit codes in verification)' : ''
    lines.push(`Checks: ${checks.join('; ')}${suffix}`)
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
}
