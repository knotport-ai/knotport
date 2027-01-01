// Which folders in Knotport's app data belong to workers, and the proof each one needs before anything
// recursive happens to it. Every profile keeps its own, one per Dispatch, with a record beside the
// folder (never inside it, where the worker writes) saying whose it is and which directory was made.
import { lstat, mkdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { DEFAULT_LOCAL_KNOTPORT_PROFILE_ID } from '../../shared/knotport-profiles/knotport-profiles'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { durableWriteTempPath, writeFileDurableIfCurrent } from '../filesystem/durable-file-write'
import { getKnotportProfilesDirectory } from '../knotport-profiles/profile-storage-paths'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import { localBotHomeFilesystem } from './bot-home'

const WORKER_FOLDERS = 'worker-folders'
const RECORD_SUFFIX = '.json'
/** A Dispatch id as Knotport makes them: one plain name, so never a dot segment or a path. */
const DISPATCH_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/** Where the profile a store belongs to keeps its workers' folders. */
export type WorkerFolderRoot = {
  userData: string
  profileId: string
  path: string
}

/** Strict: a record with anything more in it was written by someone else, and is no proof of ours. */
const recordSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    profileId: z.string(),
    dispatchId: z.string(),
    /** Absent until the workspace was made. */
    workspaceId: z.string().optional(),
    /** The directory itself, so another one put at its path is never taken for it. */
    directory: z.strictObject({ device: z.string(), inode: z.string() }).optional(),
    createdAt: z.number(),
    /** Since when nothing needs the folder; absent while something does. */
    archivedAt: z.number().optional()
  })
)

export type WorkerFolderRecord = z.infer<typeof recordSchema>

/** Follows the store, not the profile index: that one names the next profile before the app restarts. */
export function workerFolderRoot(
  store: Pick<RuntimeStore, 'getProfileStorageDirectory'>
): WorkerFolderRoot | null {
  const directory = store.getProfileStorageDirectory?.()
  if (!directory) {
    return null
  }
  const above = dirname(dirname(directory))
  const inProfiles = getKnotportProfilesDirectory(above) === dirname(directory)
  // A store outside the profiles folder is the one its data folder had before there were any.
  const userData = inProfiles ? above : directory
  const profileId = inProfiles ? basename(directory) : DEFAULT_LOCAL_KNOTPORT_PROFILE_ID
  return { userData, profileId, path: join(userData, WORKER_FOLDERS, profileId) }
}

export const workerFolderPath = (root: WorkerFolderRoot, dispatchId: string): string =>
  join(root.path, dispatchId)

const recordPath = (root: WorkerFolderRoot, dispatchId: string): string =>
  join(root.path, `${dispatchId}${RECORD_SUFFIX}`)

/** The Dispatch a workspace's folder was made for, by where it is alone; null for any other place. */
export function workerFolderDispatch(
  workspace: Pick<FolderWorkspace, 'folderPath'>,
  root: WorkerFolderRoot
): string | null {
  const name = basename(workspace.folderPath)
  return DISPATCH_ID.test(name) && workspace.folderPath === workerFolderPath(root, name)
    ? name
    : null
}

/** The root's own place on disk. Null unless that is where both of its levels claim to be: with a link at
 *  either one it is somewhere else, and nothing in it is read, written or removed. */
export async function realWorkerFolderRoot(root: WorkerFolderRoot): Promise<string | null> {
  try {
    const real = await realpath(root.path)
    const claimed = join(await realpath(root.userData), WORKER_FOLDERS, root.profileId)
    return real === claimed ? real : null
  } catch {
    return null
  }
}

/** Whether the very directory a record names is at `path`; null when nothing is there. */
export async function holdsRecordedDirectory(
  path: string,
  { directory: made }: WorkerFolderRecord
): Promise<boolean | null> {
  try {
    const found = await identityOf(path)
    return found !== null && isDeepStrictEqual(found, made)
  } catch (error) {
    return errnoCodeOrUnknown(error) === 'ENOENT' ? null : false
  }
}

type Identity = NonNullable<WorkerFolderRecord['directory']>

async function identityOf(
  path: string,
  kind: 'isDirectory' | 'isFile' = 'isDirectory'
): Promise<Identity | null> {
  const found = await lstat(path, { bigint: true })
  return found[kind]() ? { device: found.dev.toString(), inode: found.ino.toString() } : null
}

async function makeOne(path: string): Promise<boolean> {
  try {
    await mkdir(path)
    return true
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'EEXIST') {
      return false
    }
    throw error
  }
}

/** Makes the folder for one Dispatch, recorded before it exists. Refuses one that is already there. */
export async function reserveWorkerFolder(
  root: WorkerFolderRoot,
  dispatchId: string
): Promise<WorkerFolderRecord> {
  if (!DISPATCH_ID.test(dispatchId)) {
    throw new Error('worker_folder_name_invalid')
  }
  // Each level is looked at before anything is made in it.
  for (const path of [dirname(root.path), root.path]) {
    if (!(await makeOne(path)) && !(await lstat(path)).isDirectory()) {
      throw new Error('worker_folder_root_redirected')
    }
  }
  if (!(await realWorkerFolderRoot(root))) {
    throw new Error('worker_folder_root_redirected')
  }
  const reserved: WorkerFolderRecord = {
    version: 1,
    profileId: root.profileId,
    dispatchId,
    createdAt: Date.now()
  }
  const written = await localBotHomeFilesystem.writeText(
    recordPath(root, dispatchId),
    JSON.stringify(reserved),
    { exclusive: true }
  )
  if (!written) {
    throw new Error('worker_folder_exists')
  }
  const path = workerFolderPath(root, dispatchId)
  if (!(await makeOne(path))) {
    await forgetWorkerFolder(root, reserved)
    throw new Error('worker_folder_exists')
  }
  const directory = await identityOf(path)
  const record = directory && { ...reserved, directory }
  if (!record || !(await changeWorkerFolderRecord(root, reserved, record))) {
    throw new Error('worker_folder_root_redirected')
  }
  return record
}

/** Whether a record still says all of what `expected` says, in a root that still is the real one. */
export async function isCurrentWorkerFolderRecord(
  root: WorkerFolderRoot,
  expected: WorkerFolderRecord
): Promise<boolean> {
  return (
    (await realWorkerFolderRoot(root)) !== null &&
    isDeepStrictEqual(await readWorkerFolderRecord(root, expected.dispatchId), expected)
  )
}

/** Changes a record that still says what `expected` says. False writes nothing: one that is gone, says
 *  something else or lies behind a link is never made or put back. That holds until the new text takes its
 *  place: the very same file is looked at again right before each try to replace it. */
export async function changeWorkerFolderRecord(
  root: WorkerFolderRoot,
  expected: WorkerFolderRecord,
  next: WorkerFolderRecord
): Promise<boolean> {
  const path = recordPath(root, expected.dispatchId)
  const fileNow = (): Promise<Identity | null> => identityOf(path, 'isFile').catch(() => null)
  const file = await fileNow()
  const isSame = async (): Promise<boolean> =>
    file !== null &&
    (await isCurrentWorkerFolderRecord(root, expected)) &&
    isDeepStrictEqual(await fileNow(), file)
  return (
    (await isSame()) &&
    writeFileDurableIfCurrent(durableWriteTempPath(path), path, JSON.stringify(next), isSame)
  )
}

/** Null for a record that is missing, unreadable, another profile's or Dispatch's, or says more than ours do. */
export async function readWorkerFolderRecord(
  root: WorkerFolderRoot,
  dispatchId: string
): Promise<WorkerFolderRecord | null> {
  const text = await localBotHomeFilesystem.readText(recordPath(root, dispatchId))
  try {
    const record = recordSchema.parse(JSON.parse(text ?? ''))
    return record.profileId === root.profileId && record.dispatchId === dispatchId ? record : null
  } catch {
    return null
  }
}

/** Every folder with a record. Anything else in there is not a worker's and is left alone. */
export async function listWorkerFolderRecords(
  root: WorkerFolderRoot
): Promise<WorkerFolderRecord[]> {
  const ids = (await localBotHomeFilesystem.listNames(root.path)).flatMap((name) => {
    const id = name.endsWith(RECORD_SUFFIX) ? name.slice(0, -RECORD_SUFFIX.length) : ''
    return DISPATCH_ID.test(id) ? [id] : []
  })
  const records = await Promise.all(ids.map((id) => readWorkerFolderRecord(root, id)))
  return records.flatMap((record) => record ?? [])
}

/** Forgets a folder that is gone, as long as its record is still the same one. */
export async function forgetWorkerFolder(
  root: WorkerFolderRoot,
  record: WorkerFolderRecord
): Promise<void> {
  if (await isCurrentWorkerFolderRecord(root, record)) {
    await unlink(recordPath(root, record.dispatchId))
  }
}

/** Takes back a folder nothing was put in yet; one with files in it stays, with its record. */
export async function releaseEmptyWorkerFolder(
  root: WorkerFolderRoot,
  record: WorkerFolderRecord
): Promise<boolean> {
  if (!(await isCurrentWorkerFolderRecord(root, record))) {
    return false
  }
  const path = workerFolderPath(root, record.dispatchId)
  // A record that never learned which directory was made has only its place to go by.
  if (record.directory && (await holdsRecordedDirectory(path, record)) === false) {
    return false
  }
  try {
    await rmdir(path)
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'ENOENT') {
      return false
    }
  }
  await forgetWorkerFolder(root, record)
  return true
}

const busy = new Map<string, Promise<void>>()

/** One thing at a time per folder: a follow-up brings it back, or cleanup takes it, never both at once. */
export async function withWorkerFolder<Result>(
  root: WorkerFolderRoot,
  dispatchId: string,
  work: () => Promise<Result>
): Promise<Result> {
  const path = workerFolderPath(root, dispatchId)
  const mine = (busy.get(path) ?? Promise.resolve()).then(work)
  const settled = mine.then(
    () => undefined,
    () => undefined
  )
  busy.set(path, settled)
  try {
    return await mine
  } finally {
    if (busy.get(path) === settled) {
      busy.delete(path)
    }
  }
}
