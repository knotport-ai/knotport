// One-line and markdown views of a Project's consensus, shared by worker prompts, the CLI and Home.
import { isOwnerAuthority } from '../bot-memory/ledger'
import { isConsensusDormant, type ConsensusEntry, type FoldedConsensus } from './consensus-ledger'

export const CONSENSUS_INDEX_CAP = 12
export type ConsensusIndex = { lines: string[]; more: number }

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

function ageText(iso: string, nowMs: number): string {
  const age = Math.max(0, nowMs - Date.parse(iso))
  if (age < MINUTE_MS) {
    return 'just now'
  }
  if (age < HOUR_MS) {
    return `${Math.floor(age / MINUTE_MS)}m ago`
  }
  return age < DAY_MS ? `${Math.floor(age / HOUR_MS)}h ago` : `${Math.floor(age / DAY_MS)}d ago`
}

/** Last cited first, then last changed; entries never cited follow the cited ones. */
export function byConsensusUse(a: ConsensusEntry, b: ConsensusEntry): number {
  return (
    (b.lastCitedAt ?? '').localeCompare(a.lastCitedAt ?? '') ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.number - a.number
  )
}

export function consensusLine(entry: ConsensusEntry, nowMs: number): string {
  const who = isOwnerAuthority(entry.authority) ? 'owner' : 'agent'
  return `#${entry.number} ${entry.claim} (${who} · ${ageText(entry.updatedAt, nowMs)})`
}

/** Active entries a new worker should know, newest use first. Dormant ones stay searchable only. */
export function activeConsensusForIndex(folded: FoldedConsensus, nowMs: number): ConsensusEntry[] {
  return folded.entries
    .filter((entry) => entry.state === 'active' && !isConsensusDormant(entry, nowMs))
    .sort(byConsensusUse)
}

export function consensusIndexLines(
  folded: FoldedConsensus,
  { nowMs, cap = CONSENSUS_INDEX_CAP }: { nowMs: number; cap?: number }
): ConsensusIndex {
  const active = activeConsensusForIndex(folded, nowMs)
  return {
    lines: active.slice(0, cap).map((entry) => consensusLine(entry, nowMs)),
    more: Math.max(0, active.length - cap)
  }
}

/** What still matters, in reading order: open conflicts, agreed entries in use, then proposals. */
export function currentConsensus(
  folded: FoldedConsensus,
  nowMs: number
): Record<'conflicting' | 'active' | 'proposed', ConsensusEntry[]> {
  const inState = (state: ConsensusEntry['state']): ConsensusEntry[] =>
    folded.entries.filter((entry) => entry.state === state).sort(byConsensusUse)
  return {
    conflicting: inState('conflicting'),
    active: activeConsensusForIndex(folded, nowMs),
    proposed: inState('proposed')
  }
}

/** The `CONSENSUS.md` beside the ledger. Regenerated on every write, so hand edits do not last. */
export function renderConsensusMarkdown(
  folded: FoldedConsensus,
  { nowMs }: { nowMs: number }
): string {
  const section = (title: string, entries: ConsensusEntry[]): string[] =>
    entries.length === 0
      ? []
      : [
          `## ${title}`,
          '',
          ...entries.map((entry) => {
            const date = entry.updatedAt.slice(0, 10)
            const why = entry.why ? ` Why: ${entry.why.replace(/\s+/g, ' ').trim()}` : ''
            return `- #${entry.number} ${entry.claim} (${date})${why}`
          }),
          ''
        ]
  const { conflicting, active, proposed } = currentConsensus(folded, nowMs)
  const body = [
    ...section('Conflicting', conflicting),
    ...section('Active', active),
    ...section('Proposed', proposed)
  ]
  return [
    '# Consensus',
    '',
    ...(body.length > 0 ? body : ['Nothing agreed yet.', '']),
    '<!-- Generated from consensus.jsonl. Use knotport collab consensus read|propose|challenge. -->',
    ''
  ].join('\n')
}
