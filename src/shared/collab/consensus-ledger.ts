// Folds a Project's consensus ledger into entries. Pure: no clock, no files.
import { isOwnerAuthority, normalizeMemoryText } from '../bot-memory/ledger'
import {
  CONSENSUS_DORMANT_DAYS,
  type ConsensusClaimFields,
  type ConsensusEntry,
  type ConsensusEvent,
  type ConsensusEventHead,
  type ConsensusState,
  type FoldedConsensus
} from './consensus-types'

export * from './consensus-types'

const DAY_MS = 24 * 60 * 60_000

function newEntry(
  event: ConsensusEventHead,
  id: string,
  number: number,
  fields: ConsensusClaimFields & Pick<ConsensusEntry, 'state' | 'supersedes' | 'bornInConflict'>
): ConsensusEntry {
  return {
    ...fields,
    id,
    number,
    spaceId: null,
    claim: normalizeMemoryText(fields.claim),
    authority: event.authority,
    source: event.source,
    createdAt: event.at,
    updatedAt: event.at,
    lastCitedAt: null,
    version: 0,
    supersededBy: null,
    stateBeforeConflict: null,
    challenge: null,
    needsYou: null,
    gates: [],
    resolution: null,
    keptNote: null
  }
}

function touch(entry: ConsensusEntry, event: ConsensusEventHead): void {
  entry.updatedAt = event.at
  entry.version += 1
}

function decide(entry: ConsensusEntry, event: ConsensusEventHead, state: ConsensusState): void {
  entry.state = state
  entry.authority = event.authority
  touch(entry, event)
}

function closeChallenge(entry: ConsensusEntry): void {
  entry.needsYou = null
  entry.gates = []
}

function supersedeEntry(old: ConsensusEntry, by: ConsensusEntry, event: ConsensusEventHead): void {
  if (old.id === by.id || old.state === 'superseded' || old.state === 'withdrawn') {
    return
  }
  decide(old, event, 'superseded')
  old.supersededBy = by.id
  by.supersedes = old.id
  closeChallenge(old)
}

/** Folds events in order. Only the owner's events settle anything: an agent's own `ratify`, `resolve`,
 *  `supersede`, `withdraw` or `downgrade` line changes nothing, however it got into the file. */
export function foldConsensus(events: readonly ConsensusEvent[]): FoldedConsensus {
  const entries: ConsensusEntry[] = []
  const byId = new Map<string, ConsensusEntry>()
  let lastSeq = 0

  const insert = (entry: ConsensusEntry): ConsensusEntry => {
    entries.push(entry)
    byId.set(entry.id, entry)
    return entry
  }

  for (const event of events) {
    lastSeq = Math.max(lastSeq, event.seq)
    const entry = byId.get(event.id)
    const byOwner = isOwnerAuthority(event.authority)
    if (event.op === 'propose') {
      if (entry) {
        continue
      }
      const created = insert(
        newEntry(event, event.id, entries.length + 1, {
          claim: event.claim,
          why: event.why,
          rejected: [...event.rejected],
          weight: event.weight,
          state: byOwner ? 'active' : 'proposed',
          supersedes: event.supersedes,
          bornInConflict: false
        })
      )
      touch(created, event)
      const old = event.supersedes ? byId.get(event.supersedes) : undefined
      if (byOwner && old) {
        supersedeEntry(old, created, event)
      }
      continue
    }
    if (event.op === 'challenge') {
      const target =
        entry ??
        insert(
          newEntry(event, event.id, entries.length + 1, {
            claim: event.challenge.question,
            why: event.challenge.why || null,
            rejected: [],
            weight: 'working',
            state: 'conflicting',
            supersedes: null,
            bornInConflict: true
          })
        )
      if (target.state === 'superseded' || target.state === 'withdrawn') {
        continue
      }
      target.challenge = event.challenge
      target.needsYou = event.needsYou
      target.gates = event.gates.map((gate) => ({ ...gate }))
      if (event.bookkeeping) {
        continue
      }
      if (target.state === 'proposed' || target.state === 'active') {
        target.stateBeforeConflict = target.state
      }
      target.state = 'conflicting'
      target.resolution = null
      if (target.bornInConflict && target.version === 0) {
        target.claim = normalizeMemoryText(event.challenge.question)
      }
      touch(target, event)
      continue
    }
    if (!entry) {
      continue
    }
    if (event.op === 'cite') {
      entry.lastCitedAt = event.at
      continue
    }
    if (!byOwner) {
      continue
    }
    applyOwnerDecision(event, entry, { byId, insert, nextNumber: entries.length + 1 })
  }
  return { entries, byId, lastSeq }
}

type OwnerDecisionEvent = Extract<
  ConsensusEvent,
  { op: 'ratify' | 'resolve' | 'supersede' | 'withdraw' | 'downgrade' }
>

function applyOwnerDecision(
  event: OwnerDecisionEvent,
  entry: ConsensusEntry,
  ledger: {
    byId: Map<string, ConsensusEntry>
    insert: (entry: ConsensusEntry) => ConsensusEntry
    nextNumber: number
  }
): void {
  switch (event.op) {
    case 'ratify': {
      if (entry.state !== 'proposed') {
        return
      }
      decide(entry, event, 'active')
      const old = entry.supersedes ? ledger.byId.get(entry.supersedes) : undefined
      if (old) {
        supersedeEntry(old, entry, event)
      }
      return
    }
    case 'resolve': {
      if (entry.state !== 'conflicting') {
        return
      }
      entry.resolution = event.resolution
      entry.keptNote = event.note
      if (event.resolution === 'not_conflict') {
        const before = entry.stateBeforeConflict
        const by = entry.authority
        decide(entry, event, before ?? 'withdrawn')
        // Nobody agreed to a proposal by saying it collides with nothing.
        entry.authority = before === 'proposed' ? by : event.authority
      } else {
        if (entry.bornInConflict && event.claim) {
          entry.claim = normalizeMemoryText(event.claim)
        }
        decide(entry, event, 'active')
      }
      closeChallenge(entry)
      return
    }
    case 'supersede': {
      const replacement =
        ledger.byId.get(event.newId) ??
        ledger.insert(
          newEntry(event, event.newId, ledger.nextNumber, {
            claim: event.claim,
            why: event.why,
            rejected: [...event.rejected],
            weight: event.weight,
            state: 'active',
            supersedes: entry.id,
            bornInConflict: false
          })
        )
      decide(replacement, event, 'active')
      if (entry.state === 'conflicting') {
        entry.resolution = 'replaced'
      }
      supersedeEntry(entry, replacement, event)
      return
    }
    case 'withdraw':
      if (entry.state !== 'superseded' && entry.state !== 'withdrawn') {
        decide(entry, event, 'withdrawn')
        closeChallenge(entry)
      }
      return
    case 'downgrade':
      if (entry.weight === 'firm') {
        entry.weight = 'working'
        touch(entry, event)
      }
  }
}

/** Finds an entry by `12`, `#12` or its stable `c_…` id. */
export function findConsensusEntry(
  folded: FoldedConsensus,
  ref: string
): ConsensusEntry | undefined {
  const trimmed = ref.trim()
  const byId = folded.byId.get(trimmed)
  if (byId) {
    return byId
  }
  const number = Number(trimmed.startsWith('#') ? trimmed.slice(1) : trimmed)
  return Number.isInteger(number) ? folded.entries[number - 1] : undefined
}

/** When the entry was last useful to anyone: cited or changed, whichever is later. */
export function consensusLastUsedMs(entry: ConsensusEntry): number {
  return Math.max(
    Date.parse(entry.updatedAt),
    entry.lastCitedAt ? Date.parse(entry.lastCitedAt) : 0
  )
}

export function isConsensusDormant(entry: ConsensusEntry, nowMs: number): boolean {
  return nowMs - consensusLastUsedMs(entry) > CONSENSUS_DORMANT_DAYS * DAY_MS
}
