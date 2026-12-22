// Reads and writes Project consensus. Every write is one synchronous append, so writes to a Project
// never interleave; each may name the version it was decided on and is refused when that moved.
import { isOwnerAuthority, normalizeMemoryText } from '../../shared/bot-memory/ledger'
import type { MemoryAuthority } from '../../shared/bot-memory/ledger'
import { redactCollabText, type CollabPathRoots } from '../../shared/collab/collab-redaction'
import {
  findConsensusEntry,
  foldConsensus,
  type ConsensusChallenge,
  type ConsensusEntry,
  type ConsensusEventBody,
  type ConsensusGateRef,
  type ConsensusNeedsYou,
  type ConsensusParty,
  type ConsensusResolution,
  type ConsensusWeight,
  type FoldedConsensus
} from '../../shared/collab/consensus-ledger'
import { renderConsensusMarkdown } from '../../shared/collab/consensus-render'
import {
  appendConsensusEvent,
  atomicWriteConsensusFile,
  CONSENSUS_MARKDOWN_FILE,
  consensusLedgerSize,
  generateCollabId,
  readConsensusLedger,
  type ConsensusLedgerRead
} from './consensus-ledger-io'

export type ConsensusActor = { authority: MemoryAuthority; source: string | null }
export type ConsensusErrorCode = 'version_conflict' | 'consensus_not_found' | 'consensus_state'

export class ConsensusError extends Error {
  constructor(
    readonly code: ConsensusErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ConsensusError'
  }
}

export type ConsensusClaimInput = {
  claim: string
  why?: string | null
  rejected?: readonly string[]
  weight?: ConsensusWeight
}

type LoadedProject = { ledger: ConsensusLedgerRead; folded: FoldedConsensus }

export type ConsensusStoreDeps = {
  folderOf: (projectId: string) => string
  rootsOf: (projectId: string) => CollabPathRoots
  now?: () => number
  onChanged?: (projectId: string) => void
}

export class ConsensusStore {
  private readonly projects = new Map<string, LoadedProject>()

  constructor(private readonly deps: ConsensusStoreDeps) {}

  read(projectId: string): FoldedConsensus {
    return this.load(projectId).folded
  }

  /** The entry a `12`, `#12` or `c_…` reference names. */
  require(projectId: string, ref: string): ConsensusEntry {
    const entry = findConsensusEntry(this.read(projectId), ref)
    if (!entry) {
      throw new ConsensusError('consensus_not_found', `This Project has no consensus ${ref}.`)
    }
    return entry
  }

  propose(
    projectId: string,
    input: ConsensusClaimInput & { supersedes?: string | null },
    actor: ConsensusActor
  ): ConsensusEntry {
    const supersedes = input.supersedes ? this.require(projectId, input.supersedes) : null
    if (supersedes && supersedes.state !== 'active') {
      throw new ConsensusError(
        'consensus_state',
        `Consensus #${supersedes.number} is ${supersedes.state}, so nothing can replace it.`
      )
    }
    const id = generateCollabId('c')
    return this.append(projectId, id, actor, {
      op: 'propose',
      id,
      ...this.claimFields(projectId, input),
      supersedes: supersedes?.id ?? null
    })
  }

  ratify(
    projectId: string,
    ref: string,
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const entry = this.decidable(projectId, ref, actor, ['proposed'], expectedVersion)
    return this.append(projectId, entry.id, actor, { op: 'ratify', id: entry.id })
  }

  /** Marks `ref` disputed, or with a null `ref` records a new collision of two signals. */
  challenge(
    projectId: string,
    input: {
      ref: string | null
      challenge: ConsensusChallenge
      needsYou?: ConsensusNeedsYou | null
      gates?: readonly ConsensusGateRef[]
    },
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const entry = input.ref ? this.require(projectId, input.ref) : null
    if (entry) {
      this.requireState(entry, ['active', 'proposed', 'conflicting'])
      this.requireVersion(entry, expectedVersion)
    }
    const id = entry?.id ?? generateCollabId('c')
    return this.append(projectId, id, actor, {
      op: 'challenge',
      id,
      challenge: this.cleanChallenge(projectId, input.challenge),
      needsYou: input.needsYou ?? entry?.needsYou ?? null,
      gates: [...(input.gates ?? entry?.gates ?? [])]
    })
  }

  /** Records which card and task gates stand for an open conflict; its meaning does not change. */
  linkConflict(
    projectId: string,
    id: string,
    links: { needsYou?: ConsensusNeedsYou | null; gates?: readonly ConsensusGateRef[] },
    actor: ConsensusActor
  ): ConsensusEntry {
    const entry = this.require(projectId, id)
    this.requireState(entry, ['conflicting'])
    if (!entry.challenge) {
      return entry
    }
    return this.append(projectId, entry.id, actor, {
      op: 'challenge',
      id: entry.id,
      challenge: entry.challenge,
      needsYou: links.needsYou === undefined ? entry.needsYou : links.needsYou,
      gates: [...(links.gates ?? entry.gates)],
      bookkeeping: true
    })
  }

  resolve(
    projectId: string,
    ref: string,
    outcome: { resolution: ConsensusResolution; claim?: string | null; note?: string | null },
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const entry = this.decidable(projectId, ref, actor, ['conflicting'], expectedVersion)
    return this.append(projectId, entry.id, actor, {
      op: 'resolve',
      id: entry.id,
      resolution: outcome.resolution,
      claim: outcome.claim ? this.clean(projectId, outcome.claim) : null,
      note: outcome.note ? this.clean(projectId, outcome.note) : null
    })
  }

  /** Replaces an entry with `by.id` when it is already recorded, or with a new active entry. */
  supersede(
    projectId: string,
    ref: string,
    by: ConsensusClaimInput & { id?: string },
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const entry = this.decidable(projectId, ref, actor, ['active', 'conflicting'], expectedVersion)
    const newId = by.id ?? generateCollabId('c')
    return this.append(projectId, newId, actor, {
      op: 'supersede',
      id: entry.id,
      newId,
      ...this.claimFields(projectId, by)
    })
  }

  withdraw(
    projectId: string,
    ref: string,
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const entry = this.decidable(projectId, ref, actor, ['proposed', 'active'], expectedVersion)
    return this.append(projectId, entry.id, actor, { op: 'withdraw', id: entry.id })
  }

  downgrade(
    projectId: string,
    ref: string,
    actor: ConsensusActor,
    expectedVersion?: number
  ): ConsensusEntry {
    const entry = this.decidable(projectId, ref, actor, ['proposed', 'active'], expectedVersion)
    return entry.weight === 'working'
      ? entry
      : this.append(projectId, entry.id, actor, { op: 'downgrade', id: entry.id })
  }

  /** Notes that an agent used the entry. One line a day per entry is enough to keep it awake. */
  cite(projectId: string, ref: string, actor: ConsensusActor): ConsensusEntry {
    const entry = this.require(projectId, ref)
    const today = new Date(this.now()).toISOString().slice(0, 10)
    return entry.lastCitedAt?.slice(0, 10) === today
      ? entry
      : this.append(projectId, entry.id, actor, { op: 'cite', id: entry.id })
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private clean(projectId: string, text: string): string {
    return normalizeMemoryText(redactCollabText(text, this.deps.rootsOf(projectId)))
  }

  private claimFields(
    projectId: string,
    input: ConsensusClaimInput
  ): Required<Pick<ConsensusEntry, 'claim' | 'why' | 'rejected' | 'weight'>> {
    return {
      claim: this.clean(projectId, input.claim),
      why: input.why ? this.clean(projectId, input.why) : null,
      rejected: (input.rejected ?? []).map((line) => this.clean(projectId, line)),
      weight: input.weight ?? 'working'
    }
  }

  private cleanChallenge(projectId: string, challenge: ConsensusChallenge): ConsensusChallenge {
    const party = (side: ConsensusParty): ConsensusParty => ({
      ...side,
      stance: this.clean(projectId, side.stance)
    })
    return {
      ...challenge,
      question: this.clean(projectId, challenge.question),
      why: this.clean(projectId, challenge.why),
      boundary: this.clean(projectId, challenge.boundary),
      proposal: challenge.proposal ? this.clean(projectId, challenge.proposal) : null,
      parties: [party(challenge.parties[0]), party(challenge.parties[1])]
    }
  }

  private decidable(
    projectId: string,
    ref: string,
    actor: ConsensusActor,
    states: readonly ConsensusEntry['state'][],
    expectedVersion: number | undefined
  ): ConsensusEntry {
    const entry = this.require(projectId, ref)
    if (!isOwnerAuthority(actor.authority)) {
      throw new ConsensusError('consensus_state', 'Only the owner can decide this.')
    }
    this.requireVersion(entry, expectedVersion)
    this.requireState(entry, states)
    return entry
  }

  private requireVersion(entry: ConsensusEntry, expectedVersion: number | undefined): void {
    if (expectedVersion !== undefined && expectedVersion !== entry.version) {
      throw new ConsensusError(
        'version_conflict',
        `Consensus #${entry.number} changed since you read it. Read it again, then retry.`
      )
    }
  }

  private requireState(entry: ConsensusEntry, states: readonly ConsensusEntry['state'][]): void {
    if (!states.includes(entry.state)) {
      throw new ConsensusError(
        'consensus_state',
        `Consensus #${entry.number} is ${entry.state}, so this does not apply to it.`
      )
    }
  }

  private load(projectId: string): LoadedProject {
    const dir = this.deps.folderOf(projectId)
    const cached = this.projects.get(projectId)
    if (cached && consensusLedgerSize(dir) === cached.ledger.size) {
      return cached
    }
    const ledger = readConsensusLedger(dir)
    const loaded = { ledger, folded: foldConsensus(ledger.events) }
    this.projects.set(projectId, loaded)
    return loaded
  }

  private append(
    projectId: string,
    resultId: string,
    actor: ConsensusActor,
    body: ConsensusEventBody
  ): ConsensusEntry {
    const dir = this.deps.folderOf(projectId)
    const nowMs = this.now()
    const ledger = appendConsensusEvent(dir, this.load(projectId).ledger, {
      at: new Date(nowMs).toISOString(),
      ...actor,
      ...body
    })
    const folded = foldConsensus(ledger.events)
    this.projects.set(projectId, { ledger, folded })
    try {
      atomicWriteConsensusFile(
        dir,
        CONSENSUS_MARKDOWN_FILE,
        renderConsensusMarkdown(folded, { nowMs })
      )
    } catch (error) {
      // The ledger already holds the change; the next write renders the file again.
      console.warn('[collab] could not write CONSENSUS.md', error)
    }
    this.deps.onChanged?.(projectId)
    return this.require(projectId, resultId)
  }
}
