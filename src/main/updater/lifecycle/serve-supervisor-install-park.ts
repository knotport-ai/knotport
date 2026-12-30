import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, realpath, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  ackFileName,
  acksDir,
  bundleCoordinationDir,
  bundleInfoPlistPath,
  formatBundleIdentity,
  isLiveRegistration,
  macAppBundleOf,
  isProcessAlive,
  parkRecordPath,
  parseServeParkRecord,
  parseServeSupervisorRegistration,
  supervisorsDir,
  SERVE_COMMIT_DEADLINE_MS,
  SERVE_PARK_ACK_WAIT_MS,
  SERVE_PARK_DEADLINE_MS,
  type ServeParkRecord,
  type ServeSupervisorRegistration
} from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'

export type ServeInstallParkResult =
  | { kind: 'parked' }
  /** Unregistered blockers retain the existing refusal; other reasons identify uncooperative supervisors. */
  | { kind: 'refused'; reason: 'unregistered' | 'unresponsive' | 'busy'; pids: number[] }
  /** The install ended first, so nothing stays paused for it. */
  | { kind: 'released' }

type ParkDeps = {
  macUserDataRoot: string
  listBlockers: () => Promise<number[]>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  ackWaitMs?: number
}

const ACK_POLL_MS = 500

/** The attempt that may hold supervisors, from before it writes anything. Releasing it ends it. */
let currentAttempt: string | null = null
/** What that attempt last asked to write, so commit and release find it without a second lookup. */
let activePark: { dir: string; record: ServeParkRecord } | null = null

/** Writes land in the order they were asked for: a release always follows the park it undoes. */
let recordWrites: Promise<void> = Promise.resolve()

function writeRecord(dir: string, record: ServeParkRecord): Promise<void> {
  const write = recordWrites.then(async () => {
    // A hold whose install ended while it waited here must not pause anything, even briefly.
    if (record.phase === 'unpark' || record.attemptId === currentAttempt) {
      await writeRecordDurably(dir, record)
    }
  })
  recordWrites = write.catch(() => {})
  return write
}

async function writeRecordDurably(dir: string, record: ServeParkRecord): Promise<void> {
  const target = parkRecordPath(dir)
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const temporary = `${target}.${process.pid}.tmp`
  const handle = await open(temporary, 'w', 0o600)
  try {
    await handle.writeFile(JSON.stringify(record))
    // Supervisors trust this record after installer exit and across system crashes; fsync before acknowledgement.
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(temporary, target)
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

async function liveRegistrations(dir: string, now: number): Promise<ServeSupervisorRegistration[]> {
  let names: string[]
  try {
    names = await readdir(supervisorsDir(dir))
  } catch {
    return []
  }
  const registrations = await Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .map(async (name) =>
        parseServeSupervisorRegistration(await readJson(join(supervisorsDir(dir), name)))
      )
  )
  return registrations.filter(
    (entry): entry is ServeSupervisorRegistration =>
      entry !== null && isLiveRegistration(entry, now) && isProcessAlive(entry.pid)
  )
}

async function readBundleIdentity(bundle: string): Promise<string> {
  try {
    return formatBundleIdentity(await stat(bundleInfoPlistPath(bundle)))
  } catch {
    return formatBundleIdentity(null)
  }
}

/** Park registered serve supervisors before desktop install; refuse other blockers. */
export async function parkServeSupervisorsForInstall(
  executable: string,
  blockers: number[],
  deps: ParkDeps
): Promise<ServeInstallParkResult> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  // Named before the first wait, so a release at any point from here on is noticed.
  const attemptId = randomUUID()
  currentAttempt = attemptId
  const isReleased = (): boolean => currentAttempt !== attemptId
  const appBundle = macAppBundleOf(executable)
  if (!appBundle) {
    // Supervisors never register outside an .app, so there is nothing to park.
    return blockers.length > 0
      ? { kind: 'refused', reason: 'unregistered', pids: blockers }
      : { kind: 'parked' }
  }
  let bundle: string
  try {
    bundle = await realpath(appBundle)
  } catch {
    return { kind: 'refused', reason: 'unregistered', pids: blockers }
  }
  const dir = bundleCoordinationDir(bundle, deps.macUserDataRoot)
  const byChild = new Map<number, ServeSupervisorRegistration>()
  for (const registration of await liveRegistrations(dir, now())) {
    if (registration.childPid !== null) {
      byChild.set(registration.childPid, registration)
    }
  }
  const unregistered = blockers.filter((pid) => !byChild.has(pid))
  if (unregistered.length > 0) {
    return { kind: 'refused', reason: 'unregistered', pids: unregistered }
  }
  const existing = parseServeParkRecord(await readJson(parkRecordPath(dir)))
  if (
    existing &&
    existing.phase === 'park' &&
    existing.installerPid !== process.pid &&
    isProcessAlive(existing.installerPid) &&
    now() < existing.parkDeadlineAt
  ) {
    return { kind: 'refused', reason: 'busy', pids: [existing.installerPid] }
  }
  const supervisorPids = [...new Set(blockers.flatMap((pid) => byChild.get(pid)?.pid ?? []))]
  const createdAt = now()
  const record: ServeParkRecord = {
    schemaVersion: 1,
    attemptId,
    installerPid: process.pid,
    phase: 'park',
    createdAt,
    parkDeadlineAt: createdAt + SERVE_PARK_DEADLINE_MS,
    commitDeadlineAt: null,
    bundleBefore: await readBundleIdentity(bundle),
    supervisorPids
  }
  if (isReleased()) {
    return { kind: 'released' }
  }
  activePark = { dir, record }
  await writeRecord(dir, record)

  const deadline = createdAt + (deps.ackWaitMs ?? SERVE_PARK_ACK_WAIT_MS)
  let missing = supervisorPids
  while (now() < deadline && !isReleased()) {
    let acked: string[]
    try {
      acked = await readdir(acksDir(dir))
    } catch {
      acked = []
    }
    missing = supervisorPids.filter(
      (pid) =>
        !acked.includes(ackFileName(record.attemptId, pid)) &&
        // A supervisor that died while parking no longer blocks anything.
        isProcessAlive(pid)
    )
    if (missing.length === 0) {
      const remaining = await deps.listBlockers().catch(() => blockers)
      if (remaining.length === 0) {
        return { kind: isReleased() ? 'released' : 'parked' }
      }
      missing = remaining
    }
    await sleep(ACK_POLL_MS)
  }
  // A newer attempt may have parked the same supervisors meanwhile.
  if (isReleased()) {
    return { kind: 'released' }
  }
  await releaseServeSupervisorPark()
  return { kind: 'refused', reason: 'unresponsive', pids: missing }
}

/** Margin so a supervisor polling at the park deadline cannot resume while commit is written. */
const COMMIT_DEADLINE_MARGIN_MS = 5_000

/** Right before the native install: from here supervisors wait for the bundle to change. */
export async function commitServeSupervisorPark(
  listBlockers: () => Promise<number[]>,
  now: () => number = Date.now
): Promise<void> {
  const park = activePark
  if (!park) {
    return
  }
  // Re-list: a server started after acknowledgements would block ShipIt.
  const blockers = await listBlockers().catch(() => null)
  if (activePark !== park) {
    // The install ended and let the supervisors go.
    return
  }
  if (blockers === null || blockers.length > 0) {
    await releaseServeSupervisorPark()
    throw new Error('A Knotport server started again before the install began.')
  }
  if (now() + COMMIT_DEADLINE_MARGIN_MS >= park.record.parkDeadlineAt) {
    // Expired holds may have restarted servers that block ShipIt; abort installation.
    await releaseServeSupervisorPark()
    throw new Error('Paused Knotport serve services resumed before the install began.')
  }
  const record: ServeParkRecord = {
    ...park.record,
    phase: 'commit',
    commitDeadlineAt: now() + SERVE_COMMIT_DEADLINE_MS
  }
  activePark = { ...park, record }
  await writeRecord(park.dir, record)
}

/** One install-on-quit commit per process; repeated will-quit passes share it. */
let quitCommit: Promise<void> | null = null

/** Install-on-quit has no park handshake: commit so running supervisors stop and new ones wait for the new bundle. */
export function commitServeSupervisorParkOnQuit(
  executable: string,
  macUserDataRoot: string,
  now: () => number = Date.now
): Promise<void> {
  quitCommit ??= writeQuitCommit(executable, macUserDataRoot, now)
  return quitCommit
}

/** Quit teardown waits on this so the process cannot exit before the last record lands. */
export async function pendingServeSupervisorQuitCommit(): Promise<void> {
  await quitCommit
  await recordWrites
}

async function writeQuitCommit(
  executable: string,
  macUserDataRoot: string,
  now: () => number
): Promise<void> {
  const appBundle = macAppBundleOf(executable)
  if (activePark?.record.phase === 'commit' || !appBundle) {
    return
  }
  try {
    const bundle = await realpath(appBundle)
    const createdAt = now()
    const record: ServeParkRecord = {
      schemaVersion: 1,
      attemptId: randomUUID(),
      installerPid: process.pid,
      phase: 'commit',
      createdAt,
      parkDeadlineAt: createdAt,
      commitDeadlineAt: createdAt + SERVE_COMMIT_DEADLINE_MS,
      bundleBefore: await readBundleIdentity(bundle),
      supervisorPids: []
    }
    const dir = bundleCoordinationDir(bundle, macUserDataRoot)
    currentAttempt = record.attemptId
    activePark = { dir, record }
    await writeRecord(dir, record)
  } catch {
    // Without a record ShipIt only fails if a helper runs, as before.
  }
}

/** Any aborted install: parked supervisors resume the old bundle right away. */
export async function releaseServeSupervisorPark(): Promise<void> {
  const park = activePark
  currentAttempt = null
  activePark = null
  quitCommit = null
  if (!park) {
    return
  }
  try {
    await writeRecord(park.dir, { ...park.record, phase: 'unpark' })
  } catch {
    // The park and commit deadlines still end the hold on their own.
  }
}

export function serveInstallRefusalMessage(
  result: Extract<ServeInstallParkResult, { kind: 'refused' }>
): string {
  const pids = result.pids.slice(0, 10).join(', ')
  if (result.reason === 'unresponsive') {
    return `Background knotport serve services (process IDs: ${pids}) did not pause for the update in time. Knotport remains open; retry the update, or stop those services first.`
  }
  if (result.reason === 'busy') {
    return 'Another Knotport window is already installing this update. Knotport remains open; retry in a minute.'
  }
  return `Close the other Knotport instances (process IDs: ${pids}) before installing this update. Background knotport serve instances also need to stop. Knotport remains open; retry the update after closing them.`
}
