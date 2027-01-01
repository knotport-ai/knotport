// Deleting a worker's folder with everything in it. The directory is first moved aside within the same
// root and looked at again there, so what is removed is the very one Knotport made and nothing that was
// put at its place meanwhile. Until then every step can be taken back.
import { lstat, mkdir, realpath, rename, rmdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { localBotHomeFilesystem } from './bot-home'
import {
  forgetWorkerFolder,
  holdsRecordedDirectory,
  isCurrentWorkerFolderRecord,
  realWorkerFolderRoot,
  workerFolderPath,
  type WorkerFolderRecord,
  type WorkerFolderRoot
} from './bot-worker-folder-record'

/** One removal's own directory. No Dispatch id starts with a dot, so it is never taken for a folder. */
const asideFolder = (root: WorkerFolderRoot, { dispatchId }: WorkerFolderRecord): string =>
  join(root.path, `.removing-${dispatchId}`)

/** Where the directory a record names is: `there`, `aside` in a removal that was cut short, or `gone`
 *  from both. Null when that can't be proven, for a changed record or something else in its place. */
export async function findWorkerFolder(
  root: WorkerFolderRoot,
  record: WorkerFolderRecord
): Promise<'there' | 'aside' | 'gone' | null> {
  const real = await realWorkerFolderRoot(root)
  if (!real || !record.directory || !(await isCurrentWorkerFolderRecord(root, record))) {
    return null
  }
  const there = await holdsRecordedDirectory(workerFolderPath(root, record.dispatchId), record)
  if (there !== null) {
    return there ? 'there' : null
  }
  const aside = asideFolder(root, record)
  const moved = await holdsRecordedDirectory(join(aside, record.dispatchId), record)
  if (moved === null) {
    return 'gone'
  }
  const isInRoot = (await realpath(aside).catch(() => null)) === join(real, basename(aside))
  return moved && isInRoot ? 'aside' : null
}

/** Moves the folder aside and says whether it is still the recorded one there. */
async function setAside(root: WorkerFolderRoot, record: WorkerFolderRecord): Promise<boolean> {
  const aside = asideFolder(root, record)
  // One left empty by a removal cut short makes way. Anything else there is unknown, stays, and ends this.
  await rmdir(aside).catch(() => undefined)
  await mkdir(aside, { mode: 0o700 })
  try {
    await rename(workerFolderPath(root, record.dispatchId), join(aside, record.dispatchId))
  } catch (error) {
    await rmdir(aside).catch(() => undefined)
    throw error
  }
  return (await findWorkerFolder(root, record)) === 'aside'
}

/** Puts back what was moved aside, unless its place was taken or the root led elsewhere meanwhile. */
async function putBack(root: WorkerFolderRoot, record: WorkerFolderRecord): Promise<void> {
  const path = workerFolderPath(root, record.dispatchId)
  const aside = asideFolder(root, record)
  const isTaken = await lstat(path).then(
    () => true,
    (error: unknown) => errnoCodeOrUnknown(error) !== 'ENOENT'
  )
  if (isTaken || !(await realWorkerFolderRoot(root))) {
    console.warn('[bots] what was in the place of a worker folder is kept beside it', aside)
    return
  }
  await rename(join(aside, record.dispatchId), path)
  await rmdir(aside)
}

/** Deletes the folder and then its record. False when it isn't provably the folder Knotport made, or when
 *  somebody has a use for it after all: then it is where it was, with nothing written. */
export async function removeWorkerFolder(
  root: WorkerFolderRoot,
  record: WorkerFolderRecord,
  isUnused: () => boolean
): Promise<boolean> {
  const place = await findWorkerFolder(root, record)
  if (place === null || !isUnused()) {
    return false
  }
  // Nobody can start using the folder once it is out of its place, so this answer holds.
  if (place === 'there' && !((await setAside(root, record)) && isUnused())) {
    await putBack(root, record)
    return false
  }
  if (place !== 'gone') {
    await localBotHomeFilesystem.removeTree(join(asideFolder(root, record), record.dispatchId))
  }
  await rmdir(asideFolder(root, record)).catch(() => undefined)
  await forgetWorkerFolder(root, record)
  return true
}
