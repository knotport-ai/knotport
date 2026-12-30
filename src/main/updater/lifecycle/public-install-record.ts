import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { valid } from 'semver'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'

type PublicInstallRecord = { fromVersion: string; targetVersion: string }

const recordPath = (): string => join(getCanonicalUserDataPath(), 'public-update-install.json')

/** Versions that do not parse compare as equal, so anything but plain semver would pass for the target. */
const isVersion = (value: unknown): value is string =>
  typeof value === 'string' && valid(value) === value

function parseRecord(text: string): PublicInstallRecord | null {
  const value: unknown = JSON.parse(text)
  if (
    value === null ||
    typeof value !== 'object' ||
    !('fromVersion' in value && 'targetVersion' in value)
  ) {
    return null
  }
  const { fromVersion, targetVersion } = value
  return isVersion(fromVersion) && isVersion(targetVersion) ? { fromVersion, targetVersion } : null
}

/** File work in the order installs asked for it, so an abandoned one cannot act on a newer record. */
let recordWork: Promise<void> = Promise.resolve()
let latestHandoff = 0

function runInOrder(work: () => Promise<void>, failure: string): Promise<void> {
  // Losing this record only costs the next launch its report.
  recordWork = recordWork.then(work).catch((error: unknown) => {
    console.warn(`[updater] ${failure}:`, error)
  })
  return recordWork
}

const removeRecord = (path: string): Promise<void> =>
  runInOrder(() => rm(path, { force: true }), 'could not clear the update handoff record')

/**
 * Notes the update about to be handed to Squirrel. Neither its acceptance nor its silence proves
 * whether the update installs, so only the next launch can tell. The result takes the note back
 * when the update was not handed over after all, unless a newer install has written its own.
 */
export async function recordPublicInstallHandoff(
  targetVersion: string
): Promise<() => Promise<void>> {
  const handoff = ++latestHandoff
  const path = recordPath()
  const record: PublicInstallRecord = { fromVersion: app.getVersion(), targetVersion }
  await runInOrder(async () => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(record), { mode: 0o600 })
  }, 'could not record the update handoff')
  return async () => {
    if (handoff === latestHandoff) {
      await removeRecord(path)
    }
  }
}

/** Reports the last handoff by the version that is actually running, once. */
export async function settlePublicInstallHandoff(): Promise<void> {
  const path = recordPath()
  // Usually no update was handed over.
  const record = await readFile(path, 'utf8')
    .then(parseRecord)
    .catch(() => null)
  await removeRecord(path)
  const running = app.getVersion()
  if (!record || !isVersion(running)) {
    return
  }
  const order = compareAppVersions(running, record.targetVersion)
  // A newer version says someone installed another release, not whether this update applied.
  const outcome = order === 0 ? 'verified' : order > 0 ? 'superseded' : 'not_applied'
  recordUpdaterLifecycle(
    `public_install_${outcome}`,
    { ...record, runningVersion: running },
    { level: order < 0 ? 'warn' : 'info' }
  )
}
