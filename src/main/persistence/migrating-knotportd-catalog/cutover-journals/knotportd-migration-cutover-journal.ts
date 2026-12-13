/** Persist journals in owner-only profile sidecars: older profile schemas drop unknown fields but retain fences, so an in-profile journal could vanish on downgrade. Unreadable journals fail closed. */
import {
  MAX_KNOTPORTD_MIGRATION_SOURCE_CUTOVERS,
  isRetainedKnotportdMigrationSourceCutover,
  parseKnotportdMigrationSourceCutover,
  type KnotportdMigrationSourceCutover
} from '../../../../shared/knotportd-migration/knotportd-migration-source-cutover'
import {
  createMigrationJournalDirectory,
  orderMigrationJournalChain
} from './migration-journal-directory'

class KnotportdMigrationCutoverJournalUnreadableError extends Error {
  constructor(detail: string) {
    super(`The migration journal cannot be read, so the SSH host stays fenced: ${detail}`)
    this.name = 'KnotportdMigrationCutoverJournalUnreadableError'
  }
}

type JournalChangeListener = (userDataPath: string) => void
let journalChangeListener: JournalChangeListener | null = null

export function setKnotportdMigrationJournalChangeListener(
  listener: JournalChangeListener | null
): void {
  journalChangeListener = listener
}

const journals = createMigrationJournalDirectory({
  directoryName: 'knotportd-migration-cutovers',
  // A manifest carries catalog rows and dormant session state, never scrollback bytes.
  maxFileBytes: 16 * 1024 * 1024,
  parse: parseKnotportdMigrationSourceCutover,
  unreadable: (detail) => new KnotportdMigrationCutoverJournalUnreadableError(detail),
  onChange: (userDataPath) => journalChangeListener?.(userDataPath)
})

export function knotportdMigrationCutoverJournalDirectory(userDataPath: string): string {
  return journals.directory(userDataPath)
}

/** Never skip an unreadable or untrusted journal. */
export function listKnotportdMigrationSourceCutovers(
  userDataPath: string
): KnotportdMigrationSourceCutover[] {
  return journals.list(userDataPath)
}

export function findKnotportdMigrationSourceCutoverForTarget(
  userDataPath: string,
  sshTargetId: string
): KnotportdMigrationSourceCutover | null {
  const chain = listKnotportdMigrationCutoverChainForTarget(userDataPath, sshTargetId)
  return chain.at(-1) ?? null
}

/** Oldest first; throws unless the target's journals form one chain of delta moves. */
export function listKnotportdMigrationCutoverChainForTarget(
  userDataPath: string,
  sshTargetId: string
): KnotportdMigrationSourceCutover[] {
  const matches = listKnotportdMigrationSourceCutovers(userDataPath).filter(
    (cutover) => cutover.sshTargetId === sshTargetId
  )
  return orderMigrationJournalChain(
    matches,
    (detail) => new KnotportdMigrationCutoverJournalUnreadableError(detail),
    `SSH target ${sshTargetId}`
  )
}

/** Flush before returning so later fence writes always have a durable journal. */
export function writeKnotportdMigrationSourceCutover(
  userDataPath: string,
  cutover: KnotportdMigrationSourceCutover
): void {
  const parsed = parseKnotportdMigrationSourceCutover(cutover)
  const existing = listKnotportdMigrationSourceCutovers(userDataPath)
  // Finished retained cutovers can wait two releases; only in-flight journals count toward the bound.
  const inFlight = existing.filter(
    (entry) => entry.phase !== 'source-retired' && !isRetainedKnotportdMigrationSourceCutover(entry)
  )
  if (
    !existing.some((entry) => entry.migrationId === parsed.migrationId) &&
    inFlight.length >= MAX_KNOTPORTD_MIGRATION_SOURCE_CUTOVERS
  ) {
    throw new Error('knotportd_migration_cutover_capacity_exceeded')
  }
  journals.write(userDataPath, parsed)
}

export function removeKnotportdMigrationSourceCutover(
  userDataPath: string,
  migrationId: string
): void {
  journals.remove(userDataPath, migrationId)
}

export function removeKnotportdMigrationJournalsForDestination(
  userDataPath: string,
  sshTargetId: string,
  environmentId: string
): void {
  for (const cutover of listKnotportdMigrationSourceCutovers(userDataPath)) {
    if (cutover.sshTargetId === sshTargetId && cutover.destinationEnvironmentId === environmentId) {
      removeKnotportdMigrationSourceCutover(userDataPath, cutover.migrationId)
    }
  }
}
