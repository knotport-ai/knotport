// The shapes of a Project's consensus: ledger events and the entries they fold into.
import type { MemoryAuthority } from '../bot-memory/ledger'

export type ConsensusWeight = 'working' | 'firm'
export type ConsensusState = 'proposed' | 'active' | 'conflicting' | 'superseded' | 'withdrawn'
export type ConsensusResolution = 'kept' | 'replaced' | 'divergence' | 'not_conflict'

export const CONSENSUS_WEIGHTS = ['working', 'firm'] as const satisfies readonly ConsensusWeight[]

export const CONSENSUS_LIMITS = {
  claim: 240,
  why: 600,
  rejected: 240,
  rejectedCount: 6,
  because: 400
} as const

/** An active entry nobody cited or changed for this long leaves the index, never the ledger. */
export const CONSENSUS_DORMANT_DAYS = 30

/** One side of a conflict: a live work signal or an entry already in the ledger. */
export type ConsensusParty = {
  kind: 'signal' | 'consensus'
  id: string
  /** Host-made name of the agent, never what the agent called itself. */
  label: string
  /** What this side holds, in its own words. */
  stance: string
  paneKey: string | null
  /** Mailbox address the owner's conclusion is sent to. */
  address: string | null
  taskId: string | null
}

export type ConsensusGateRef = {
  taskId: string
  gateId: string | null
  state: 'open' | 'deferred'
}

export type ConsensusNeedsYou = { botId: string; itemUid: string }

export type ConsensusChallenge = {
  question: string
  why: string
  /** Which part of the work is disputed, in the evaluator's or challenger's words. */
  boundary: string
  proposal: string | null
  parties: [ConsensusParty, ConsensusParty]
  /** Project-relative files the two sides were seen writing inside the dispute. */
  refs: string[]
  /** Identifies the pair, so one collision never opens two decisions. */
  pairKey: string
  /** Hash of both sides' words; it only answers "did the text change". */
  fingerprint: string
}

export type ConsensusEventHead = {
  v: 1
  seq: number
  at: string
  authority: MemoryAuthority
  source: string | null
  prev?: string
}

export type ConsensusClaimFields = {
  claim: string
  why: string | null
  rejected: string[]
  weight: ConsensusWeight
}

export type ConsensusEventBody =
  | ({ op: 'propose'; id: string; supersedes: string | null } & ConsensusClaimFields)
  | { op: 'ratify'; id: string }
  | {
      op: 'challenge'
      /** An existing entry that is now disputed, or a new id for two colliding signals. */
      id: string
      challenge: ConsensusChallenge
      needsYou: ConsensusNeedsYou | null
      gates: ConsensusGateRef[]
      /** Only the card or gate references changed, so readers' versions stay valid. */
      bookkeeping?: true
    }
  | {
      op: 'resolve'
      id: string
      resolution: ConsensusResolution
      /** The agreed wording for two colliding signals; ignored for a disputed existing entry. */
      claim: string | null
      note: string | null
    }
  | ({ op: 'supersede'; id: string; newId: string } & ConsensusClaimFields)
  | { op: 'withdraw'; id: string }
  | { op: 'downgrade'; id: string }
  | { op: 'cite'; id: string }

export type ConsensusEvent = ConsensusEventHead & ConsensusEventBody

export type ConsensusEntry = ConsensusClaimFields & {
  id: string
  /** Short number inside the Project, shown as `#12`. */
  number: number
  spaceId: null
  state: ConsensusState
  /** Who put the entry in its present state; an active entry is always the owner's decision. */
  authority: MemoryAuthority
  source: string | null
  createdAt: string
  updatedAt: string
  lastCitedAt: string | null
  /** Counts changes to the entry's meaning; a writer names the version it read. */
  version: number
  supersedes: string | null
  supersededBy: string | null
  /** The entry began as a collision of two signals, so it had no agreed wording before. */
  bornInConflict: boolean
  /** What a disputed entry was, which it is again when the owner sees no conflict. */
  stateBeforeConflict: 'proposed' | 'active' | null
  challenge: ConsensusChallenge | null
  needsYou: ConsensusNeedsYou | null
  gates: ConsensusGateRef[]
  resolution: ConsensusResolution | null
  keptNote: string | null
}

export type FoldedConsensus = {
  /** Every entry in the order it was numbered. */
  entries: ConsensusEntry[]
  byId: Map<string, ConsensusEntry>
  lastSeq: number
}
