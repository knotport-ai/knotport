// Words a conflict for the record: one an agent raised itself, or one the local model found.
import { normalizeMemoryText } from '../../shared/bot-memory/ledger'
import { relativizeCollabRefs, type CollabPathRoots } from '../../shared/collab/collab-redaction'
import { CONSENSUS_LIMITS } from '../../shared/collab/consensus-ledger'
import { workSignalText, type WorkSignal } from '../../shared/collab/work-signal'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { FoundConflict } from './collab-conflict-detector'
import type { RaisedConflict } from './collab-conflict-gate'
import {
  consensusSide,
  pairFingerprint,
  pairKey,
  sideParty,
  signalSide,
  type CollabSide
} from './collab-conflict-pairs'
import type { CollabProject } from './collab-project-resolver'
import { generateCollabId } from './consensus-ledger-io'
import { ConsensusError, type ConsensusStore } from './consensus-store'
import type { WorkSignalStore } from './work-signal-store'

/** An agent as the host verified it; nothing here comes from what the agent said about itself. */
export type CollabCaller = {
  project: CollabProject
  paneKey: string
  sessionId: string | null
  address: string | null
  worktreeId: string
  taskId: string | null
  label: string
}

export type AgentChallenge = {
  target: { consensus: string } | { signal: string }
  because: string
  propose?: string
}

type CollabStores = { signals: WorkSignalStore; consensus: ConsensusStore }

function challengedSide(
  caller: CollabCaller,
  target: AgentChallenge['target'],
  { signals, consensus }: CollabStores
): CollabSide {
  const projectId = caller.project.id
  if ('consensus' in target) {
    return consensusSide(consensus.require(projectId, target.consensus))
  }
  const signal = signals.get(projectId, target.signal)
  if (!signal) {
    throw new ConsensusError(
      'consensus_not_found',
      `This Project has no active signal ${target.signal}.`
    )
  }
  if (signal.paneKey === caller.paneKey) {
    throw new ConsensusError('consensus_state', 'You cannot challenge your own signal.')
  }
  return signalSide(signal)
}

export function challengeRaisedBy(
  caller: CollabCaller,
  input: AgentChallenge,
  stores: CollabStores
): RaisedConflict {
  const target = challengedSide(caller, input.target, stores)
  const own = signalSide(
    stores.signals.ofPane(caller.project.id, caller.paneKey) ?? unsaidSignal(caller)
  )
  const because = normalizeMemoryText(input.because)
  const targetWords =
    target.kind === 'signal'
      ? normalizeMemoryText(workSignalText(target.signal))
      : target.entry.claim
  return {
    keepsWords: true,
    challenge: {
      question:
        target.kind === 'signal'
          ? `${caller.label} and ${target.signal.label} cannot both be right. Which way should it go?`
          : `Should consensus #${target.entry.number} still hold?`,
      why: because,
      boundary: because,
      proposal: input.propose ?? null,
      parties: [
        sideParty(own, because),
        sideParty(target, sliceAtCodeUnitLimit(targetWords, CONSENSUS_LIMITS.because))
      ],
      refs: [],
      pairKey: pairKey(own.id, target.id),
      fingerprint: pairFingerprint(own, target)
    }
  }
}

export function conflictRaisedBy(found: FoundConflict, roots: CollabPathRoots): RaisedConflict {
  return {
    filesOut: found.filesOut,
    challenge: {
      question: found.question,
      why: found.why,
      boundary: found.boundary,
      proposal: null,
      parties: [sideParty(found.a, found.quoteA), sideParty(found.b, found.quoteB)],
      refs: relativizeCollabRefs(found.filesIn, roots),
      pairKey: pairKey(found.a.id, found.b.id),
      fingerprint: pairFingerprint(found.a, found.b)
    }
  }
}

/** Stands in for a challenger that never said what it is doing; it is not kept or shown. */
function unsaidSignal(caller: CollabCaller): WorkSignal {
  const { project, ...from } = caller
  return {
    ...from,
    id: generateCollabId('s'),
    projectId: project.id,
    spaceId: null,
    intent: '',
    touching: [],
    assumes: [],
    state: 'parked',
    createdAt: 0,
    updatedAt: 0,
    expiresAt: 0
  }
}
