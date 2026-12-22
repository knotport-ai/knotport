// What `knotport collab` prints for a person or an agent reading the terminal.
import type { CollabConsensusView, CollabSignalView } from '../../shared/collab/collab-views'

export function formatSignals(signals: readonly CollabSignalView[]): string {
  if (signals.length === 0) {
    return 'Nobody has said what they are working on.'
  }
  return signals
    .map(({ id, label, mine, state, intent, touching, assumes }) =>
      [
        `${id} ${label}${mine ? ' (you)' : ''}: ${intent} [${state}]`,
        ...touching.map((line) => `  touching: ${line}`),
        ...assumes.map((line) => `  assumes: ${line}`)
      ].join('\n')
    )
    .join('\n')
}

export function formatConsensusIndex(lines: readonly string[], more: number): string {
  if (lines.length === 0) {
    return 'No matching consensus.'
  }
  return [
    ...lines,
    ...(more > 0 ? [`${more} more; use knotport collab consensus read --search '...'`] : [])
  ].join('\n')
}

export function formatConsensus(entry: CollabConsensusView): string {
  const { number, id, state, weight, claim, why, rejected, keptNote, conflict } = entry
  return [
    `#${number} ${claim}`,
    `${state} · ${weight} · ${id}`,
    ...(why ? [`Why: ${why}`] : []),
    ...rejected.map((option) => `Rejected: ${option}`),
    ...(keptNote ? [`Note: ${keptNote}`] : []),
    ...(conflict
      ? [
          `Waiting for the owner: ${conflict.question}`,
          ...conflict.sides.map((side) => `  ${side.label}: "${side.stance}"`),
          ...(conflict.why ? [`  Why they collide: ${conflict.why}`] : []),
          ...(conflict.proposal ? [`  Proposed: ${conflict.proposal}`] : [])
        ]
      : [])
  ].join('\n')
}
