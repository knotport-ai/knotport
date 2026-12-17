import type { BoardSeed } from '../../../../shared/orchestration/scheduler'
import type { OrchestrationDb } from '../db/orchestration-db'
import { scannerFor } from './scan/scanner'
import type { ScanInput } from './scan/contract'

export type AdmissionCard = Pick<BoardSeed, 'key' | 'botUid' | 'dispatchIds' | 'updatedAt'> & {
  fingerprint?: string
}
const known = new WeakMap<OrchestrationDb, Map<string, AdmissionCard>>()

// Keep only compact identities from the newest observation, including after Tasks closes.
export function rememberCards(
  db: OrchestrationDb,
  cards: BoardSeed[],
  inputs: Map<string, ScanInput>
) {
  const index = known.get(db) ?? new Map<string, AdmissionCard>()
  known.set(db, index)
  let changed = false
  for (const { key, botUid, dispatchIds, updatedAt } of cards) {
    if (key.startsWith('task:')) {
      continue
    }
    const input = inputs.get(key)
    if (input && (scannerFor(db)?.observe(input) ?? input.fingerprint) !== input.fingerprint) {
      continue
    }
    const fingerprint = input?.fingerprint
    const previous = index.get(key)
    if (
      previous &&
      (previous.updatedAt > updatedAt ||
        (previous.updatedAt === updatedAt && (previous.fingerprint ?? '') >= (fingerprint ?? '')))
    ) {
      continue
    }
    index.delete(key)
    index.set(key, { key, botUid, dispatchIds, updatedAt, fingerprint })
    changed = true
  }
  while (index.size > 5000) {
    index.delete(index.keys().next().value!)
  }
  if (changed) {
    db.workerAdmissionChanged?.()
  }
}

export function admissionCards(db: OrchestrationDb): AdmissionCard[] {
  const scanner = scannerFor(db)
  const cards = Array.from(known.get(db)?.values() ?? [], (card) =>
    card.botUid || card.key.startsWith('knotport:item:')
      ? { ...card, fingerprint: scanner?.itemFingerprint(card.key) }
      : card
  )
  return [...cards, ...(scanner?.admissionItems() ?? [])]
}
