// The two sides of a possible conflict: who they are, what they said, and whether it is settled.
import { createHash } from 'node:crypto'
import { normalizeMemoryText } from '../../shared/bot-memory/ledger'
import type {
  ConsensusEntry,
  ConsensusParty,
  FoldedConsensus
} from '../../shared/collab/consensus-ledger'
import { workSignalText, type WorkSignal } from '../../shared/collab/work-signal'

export type CollabSide =
  | { kind: 'signal'; id: string; signal: WorkSignal }
  | { kind: 'consensus'; id: string; entry: ConsensusEntry }

export const signalSide = (signal: WorkSignal): CollabSide => ({
  kind: 'signal',
  id: signal.id,
  signal
})
export const consensusSide = (entry: ConsensusEntry): CollabSide => ({
  kind: 'consensus',
  id: entry.id,
  entry
})

export function sideText(side: CollabSide): string {
  if (side.kind === 'signal') {
    return workSignalText(side.signal)
  }
  return side.entry.why ? `${side.entry.claim}\n${side.entry.why}` : side.entry.claim
}

export function sideLabel(side: CollabSide): string {
  return side.kind === 'signal' ? side.signal.label : `consensus #${side.entry.number}`
}

/** `stance` is what this side holds in the dispute, which the owner's choice can adopt as is. */
export function sideParty(side: CollabSide, stance: string): ConsensusParty {
  const signal = side.kind === 'signal' ? side.signal : null
  return {
    kind: side.kind,
    id: side.id,
    label: sideLabel(side),
    stance,
    paneKey: signal?.paneKey ?? null,
    address: signal?.address ?? null,
    taskId: signal?.taskId ?? null
  }
}

export function pairKey(a: string, b: string): string {
  return [a, b].sort().join('|')
}

/** Changes when either side's words change; it says nothing about what they mean. */
export function pairFingerprint(a: CollabSide, b: CollabSide): string {
  const texts = [a, b].map((side) => normalizeMemoryText(sideText(side))).sort()
  return createHash('sha256').update(texts.join('\n'), 'utf8').digest('hex')
}

/** One pane is one line of work, even after its signal expired and came back under a new id. */
function sameParty(party: ConsensusParty, side: Pick<ConsensusParty, 'id' | 'paneKey'>): boolean {
  return party.id === side.id || (party.paneKey !== null && party.paneKey === side.paneKey)
}

/** The open conflict between these two sides, in either order. */
export function openConflictOf(
  folded: FoldedConsensus,
  a: Pick<ConsensusParty, 'id' | 'paneKey'>,
  b: Pick<ConsensusParty, 'id' | 'paneKey'>
): ConsensusEntry | undefined {
  return folded.entries.find((entry) => {
    if (entry.state !== 'conflicting' || !entry.challenge) {
      return false
    }
    const [first, second] = entry.challenge.parties
    return (
      (sameParty(first, a) && sameParty(second, b)) || (sameParty(first, b) && sameParty(second, a))
    )
  })
}

/** Whether asking about the pair again would tell nobody anything new: the owner let the two go
 *  separate ways, or it was already raised and neither side has changed its words since. */
export function isPairSettled(folded: FoldedConsensus, a: CollabSide, b: CollabSide): boolean {
  const key = pairKey(a.id, b.id)
  const fingerprint = pairFingerprint(a, b)
  return folded.entries.some(
    ({ challenge, resolution }) =>
      challenge?.pairKey === key &&
      (resolution === 'divergence' || challenge.fingerprint === fingerprint)
  )
}
