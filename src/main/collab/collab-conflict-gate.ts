// What happens when two lines of work collide, and when the owner has decided: the record, the
// held files, the decision item, the notices and the task gates move together from here.
import {
  conclusionNotice,
  conflictNotice,
  conflictOptions,
  divergenceClaim,
  type ConflictAnswer
} from '../../shared/collab/conflict-choices'
import {
  CONSENSUS_LIMITS,
  type ConsensusChallenge,
  type ConsensusEntry,
  type ConsensusParty
} from '../../shared/collab/consensus-ledger'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { CollabNotice } from './collab-agent-notice'
import { openConflictOf } from './collab-conflict-pairs'
import { openGatesForConflict, resolveGatesForConflict } from './collab-decision-gates'
import type { CollabNeedsYouBridge } from './collab-needs-you-bridge'
import type { CollabScopedPause } from './collab-scoped-pause'
import { ConsensusError, type ConsensusActor, type ConsensusStore } from './consensus-store'

export type RaisedConflict = {
  challenge: ConsensusChallenge
  /** Files the two sides wrote recently that the dispute does not touch. */
  filesOut?: readonly string[]
  /** An agent adding to a conflict that is already open; both sides' recorded words stay. */
  keepsWords?: boolean
}

export type CollabConflictGateDeps = {
  consensus: ConsensusStore
  pause: CollabScopedPause
  needsYou: Pick<CollabNeedsYouBridge, 'show' | 'resume' | 'settle'>
  db: () => OrchestrationDb | null
  notify: (address: string, notice: CollabNotice) => void
}

/** Knotport keeps the books of a conflict; it never decides one. */
const KNOTPORT: ConsensusActor = { authority: 'bot', source: 'knotport' }

export class CollabConflictGate {
  /** Open conflicts with a gate still waiting for a worker to rest, and their Projects. */
  private readonly deferred = new Map<string, string>()

  constructor(private readonly deps: CollabConflictGateDeps) {}

  raise(projectId: string, raised: RaisedConflict, actor: ConsensusActor): ConsensusEntry {
    const { consensus } = this.deps
    const [a, b] = raised.challenge.parties
    const folded = consensus.read(projectId)
    const open = openConflictOf(folded, a, b)
    const disputed = open ?? this.disputedEntry(projectId, raised.challenge.parties)
    if (!open && disputed?.state === 'conflicting') {
      throw new ConsensusError(
        'consensus_state',
        `Consensus #${disputed.number} is already waiting for the owner's decision.`
      )
    }
    const challenge = mergedChallenge(open?.challenge ?? null, raised)
    const entry = consensus.challenge(projectId, { ref: disputed?.id ?? null, challenge }, actor)
    this.deps.pause.open({
      id: entry.id,
      number: entry.number,
      challenge: entry.challenge ?? challenge,
      filesOut: raised.filesOut
    })
    const linked = this.openGates(projectId, entry)
    if (open?.challenge?.question !== entry.challenge?.question) {
      this.tell(entry, conflictNotice(entry.number, entry.challenge?.question ?? entry.claim))
    }
    void this.deps.needsYou.show(projectId, entry.id)
    return linked
  }

  resolve(
    projectId: string,
    ref: string,
    answer: ConflictAnswer,
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const { consensus } = this.deps
    const entry = consensus.require(projectId, ref)
    if (entry.state !== 'conflicting' || !entry.challenge) {
      throw new ConsensusError(
        'consensus_state',
        `Consensus #${entry.number} has no open conflict to decide.`
      )
    }
    const settled = this.record(projectId, entry, entry.challenge, answer, actor, expectedVersion)
    const conclusion =
      answer === 'not_conflict'
        ? 'this is not a conflict.'
        : `"${settled.claim}" (consensus #${settled.number}).`
    this.deferred.delete(entry.id)
    this.deps.pause.close(entry.id)
    void this.deps.needsYou.settle(entry.id, entry.needsYou, `The owner decided: ${conclusion}`)
    const db = this.deps.db()
    if (db) {
      resolveGatesForConflict(db, entry.gates, conclusion)
    }
    this.tell(entry, conclusionNotice(entry.number, conclusion))
    return settled
  }

  /** Picks up the Project's open conflicts after a restart. */
  restore(projectId: string): void {
    for (const entry of this.deps.consensus.read(projectId).entries) {
      if (entry.state !== 'conflicting' || !entry.challenge) {
        continue
      }
      this.deps.pause.open({ id: entry.id, number: entry.number, challenge: entry.challenge })
      this.trackDeferred(projectId, entry)
      void this.deps.needsYou.resume(projectId, entry.id)
    }
  }

  retryDeferredGates(db: OrchestrationDb): void {
    for (const [id, projectId] of this.deferred) {
      const entry = this.deps.consensus.read(projectId).byId.get(id)
      if (entry?.state === 'conflicting') {
        this.openGates(projectId, entry, db)
      } else {
        this.deferred.delete(id)
      }
    }
  }

  private openGates(
    projectId: string,
    entry: ConsensusEntry,
    db: OrchestrationDb | null = this.deps.db()
  ): ConsensusEntry {
    if (!db || !entry.challenge) {
      return entry
    }
    const gates = openGatesForConflict(db, entry.challenge.parties, entry.gates, {
      question: entry.challenge.question,
      options: conflictOptions(entry.challenge).map((option) => option.label)
    })
    const linked =
      JSON.stringify(gates) === JSON.stringify(entry.gates)
        ? entry
        : this.deps.consensus.linkConflict(projectId, entry.id, { gates }, KNOTPORT)
    this.trackDeferred(projectId, linked)
    return linked
  }

  private trackDeferred(projectId: string, entry: ConsensusEntry): void {
    if (entry.gates.some((gate) => gate.state === 'deferred')) {
      this.deferred.set(entry.id, projectId)
    } else {
      this.deferred.delete(entry.id)
    }
  }

  /** The recorded entry one side is, when the conflict is about something already written down. An
   *  agreed entry is what is disputed, not the proposal that collides with it. */
  private disputedEntry(
    projectId: string,
    parties: readonly ConsensusParty[]
  ): ConsensusEntry | null {
    const entries = parties
      .filter((party) => party.kind === 'consensus')
      .map((party) => this.deps.consensus.require(projectId, party.id))
    return entries.find((entry) => entry.state !== 'proposed') ?? entries[0] ?? null
  }

  private record(
    projectId: string,
    entry: ConsensusEntry,
    challenge: ConsensusChallenge,
    answer: ConflictAnswer,
    actor: ConsensusActor,
    version: number | undefined
  ): ConsensusEntry {
    const { consensus } = this.deps
    const [a, b] = challenge.parties
    const resolve = (
      resolution: 'kept' | 'replaced' | 'divergence' | 'not_conflict',
      claim: string | null,
      note: string | null
    ): ConsensusEntry =>
      consensus.resolve(projectId, entry.id, { resolution, claim, note }, actor, version)

    if (answer === 'not_conflict') {
      return resolve('not_conflict', null, null)
    }
    if (answer === 'divergence') {
      const claim = divergenceClaim(challenge)
      return resolve('divergence', claim, claim)
    }
    const chosen = answer === 'side_a' ? a : answer === 'side_b' ? b : null
    const words =
      typeof answer === 'object' ? answer.words : (chosen?.stance ?? challenge.proposal ?? '')
    if (!words.trim()) {
      throw new ConsensusError('consensus_state', 'This conflict has no proposal to adopt.')
    }
    const claim = sliceAtCodeUnitLimit(words.trim(), CONSENSUS_LIMITS.claim)
    if (entry.bornInConflict) {
      return resolve('replaced', claim, claim === words.trim() ? null : words)
    }
    const other = a.id === entry.id ? b : a
    const rival = other.kind === 'consensus' ? consensus.require(projectId, other.id) : null
    if (chosen?.id === entry.id) {
      const kept = resolve('kept', null, `Kept after ${other.label} disputed it: ${challenge.why}`)
      this.dropRival(projectId, rival, actor)
      return kept
    }
    if (chosen && rival) {
      return consensus.supersede(projectId, entry.id, rival, actor, version)
    }
    const replacement = consensus.supersede(
      projectId,
      entry.id,
      { claim, why: challenge.why || null, weight: entry.weight },
      actor,
      version
    )
    this.dropRival(projectId, rival, actor)
    return replacement
  }

  /** The owner chose something other than the colliding proposal, so it no longer waits. */
  private dropRival(projectId: string, rival: ConsensusEntry | null, actor: ConsensusActor): void {
    if (rival?.state === 'proposed') {
      this.deps.consensus.withdraw(projectId, rival.id, actor)
    }
  }

  private tell(entry: ConsensusEntry, notice: CollabNotice): void {
    const addresses = new Set(
      (entry.challenge?.parties ?? []).flatMap((party) => (party.address ? [party.address] : []))
    )
    addresses.forEach((address) => this.deps.notify(address, notice))
  }
}

function mergedChallenge(
  open: ConsensusChallenge | null,
  { challenge, keepsWords }: RaisedConflict
): ConsensusChallenge {
  if (!open) {
    return challenge
  }
  const refs = [...new Set([...open.refs, ...challenge.refs])]
  return keepsWords
    ? {
        ...open,
        why: challenge.why || open.why,
        proposal: challenge.proposal ?? open.proposal,
        refs
      }
    : { ...challenge, proposal: challenge.proposal ?? open.proposal, refs }
}
