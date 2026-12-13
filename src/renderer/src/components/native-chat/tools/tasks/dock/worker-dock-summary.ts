import type { Translate } from '@/i18n/use-translate'
import {
  workerDockBackgroundCommandCount,
  workerDockCommandCount,
  workerDockIsAgentKind,
  workerDockIsSubagentKind,
  workerDockJoinCounts,
  workerDockSubagentCount,
  workerDockWorkerCount
} from './worker-dock-labels'
import type { WorkerDockRowView } from './WorkerDockRow'
import { workerDockDistinctIdentities, workerDockGlyph } from './worker-dock-card-order'

/** The tray's count in words. `chip` is the short form ("2 subagents · 1 command", "1 background
 *  command"); `spoken` always names commands in full ("2 subagents, 1 background command"). */
export function workerDockCountText(
  t: Translate,
  workers: number,
  subagents: number,
  commands: number
): { chip: string; spoken: string } {
  if (!workers && !subagents && !commands) {
    return { chip: '', spoken: '' }
  }
  const chipParts: string[] = []
  const spokenParts: string[] = []
  if (workers) {
    const text = workerDockWorkerCount(t, workers)
    chipParts.push(text)
    spokenParts.push(text)
  }
  if (subagents) {
    const text = workerDockSubagentCount(t, subagents)
    chipParts.push(text)
    spokenParts.push(text)
  }
  if (commands) {
    const background = workerDockBackgroundCommandCount(t, commands)
    spokenParts.push(background)
    chipParts.push(workers || subagents ? workerDockCommandCount(t, commands) : background)
  }
  return {
    chip: workerDockJoinCounts(t, chipParts, false),
    spoken: workerDockJoinCounts(t, spokenParts, true)
  }
}

export function workerDockSummary(
  identities: readonly { id: string; state: WorkerDockRowView['state']; kind?: string }[],
  rows: ReadonlyMap<string, WorkerDockRowView>,
  t: Translate
) {
  let failures = 0
  let needsYou = 0
  let running = 0
  let workers = 0
  let subagents = 0
  const kinds = new Set<string>()
  const distinct = workerDockDistinctIdentities(identities)
  for (const row of distinct) {
    const detail = rows.get(row.id)
    const kind = row.kind ?? detail?.kind ?? 'worker'
    kinds.add(kind)
    // Orchestration workers, provider subagents, and background commands are counted apart.
    if (workerDockIsSubagentKind(kind)) {
      subagents++
    } else if (workerDockIsAgentKind(kind)) {
      workers++
    }
    const glyph = workerDockGlyph({ state: row.state, retired: detail?.retired })
    if (glyph === 'failed') {
      failures++
    } else if (glyph === 'ask') {
      needsYou++
    } else if (glyph === 'running' && row.state !== 'saving') {
      running++
    }
  }
  const total = distinct.length
  const commands = total - workers - subagents
  const { chip, spoken } = workerDockCountText(t, workers, subagents, commands)
  const attention: string[] = []
  if (needsYou > 0) {
    attention.push(
      t('components.native-chat.workerDock.needsYouCount', '{{count}} needs you', {
        count: needsYou
      })
    )
  }
  if (failures > 0) {
    attention.push(
      t('components.native-chat.workerDock.failedCount', '{{count}} failed', { count: failures })
    )
  }
  const runningLabel = running
    ? t('components.native-chat.workerDock.runningCount', '{{count}} running', { count: running })
    : ''
  return {
    failures,
    needsYou,
    attention,
    runningLabel,
    mixed: kinds.size > 1,
    total,
    workers,
    subagents,
    commands,
    label: chip,
    spoken,
    count: workerDockJoinCounts(
      t,
      [spoken, ...(attention.length ? attention : [runningLabel])].filter(Boolean),
      true
    )
  }
}

/** The chip leads with open requests and failures, then names the roster. */
function workerDockChipLabel(
  t: Translate,
  {
    summary,
    rows,
    empty
  }: {
    summary: ReturnType<typeof workerDockSummary>
    rows: { workers: number; subagents: number; commands: number }
    empty: string | null
  }
): string {
  if (empty !== null) {
    return empty
  }
  if (!summary.total) {
    return workerDockCountText(t, rows.workers, rows.subagents, rows.commands).chip
  }
  const singleAgentCategory = !(summary.workers > 0 && summary.subagents > 0)
  if (summary.attention.length) {
    const totalImplied =
      summary.failures === summary.total ||
      (summary.needsYou === summary.total && !summary.commands && singleAgentCategory)
    return workerDockJoinCounts(
      t,
      totalImplied ? summary.attention : [...summary.attention, summary.label],
      false
    )
  }
  // With background commands or both workers and subagents listed, the count names them apart.
  return summary.runningLabel && !summary.commands && singleAgentCategory
    ? summary.runningLabel
    : summary.label
}

/** The counts that name the card (header, region, chip glyph, spoken chip, pill total). A held
 *  roster can outlive its live count by a gesture; they then read the rows it still shows, while
 *  live failure and status words stay as reported. */
export function workerDockNamedCounts(
  t: Translate,
  summary: ReturnType<typeof workerDockSummary>,
  held: { workers: number; subagents: number; commands: number }
): ReturnType<typeof workerDockSummary> {
  if (summary.total) {
    return summary
  }
  const text = workerDockCountText(t, held.workers, held.subagents, held.commands)
  return {
    ...summary,
    ...held,
    total: held.workers + held.subagents + held.commands,
    label: text.chip,
    spoken: text.spoken
  }
}

/** The chip's text, its spoken form (the counts at its end name both groups in full: "2 workers, 1
 *  background command"), and the counts that name the card. */
export function workerDockChip(
  t: Translate,
  input: Parameters<typeof workerDockChipLabel>[1]
): { label: string; spoken: string; named: ReturnType<typeof workerDockSummary> } {
  const label = workerDockChipLabel(t, input)
  const named = workerDockNamedCounts(t, input.summary, input.rows)
  const spoken =
    named.spoken && label.endsWith(named.label)
      ? label.slice(0, label.length - named.label.length) + named.spoken
      : label
  return { label, spoken, named }
}
