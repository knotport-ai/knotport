// Who else has a use for a worker's folder: every place this profile and the others list, as written and as
// where it really leads, since a link from anywhere may end inside the folder. That is looked up while the
// folder is still in its place; afterwards such a link leads nowhere, and nothing could be told from it.
import { readlink, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import { parseWslUncPath, wslUncDrivePathToWindows } from '../../shared/file-access/wsl-paths'
import { listedPlaces, type ListedPlace } from '../knotport-profiles/catalog/listed-places'
import { readOtherProfilePlaces } from '../knotport-profiles/catalog/other-profile-places'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import type { WorkerFolderRecord, WorkerFolderRoot } from './bot-worker-folder-record'

/** A drive that takes longer than this to answer doesn't tell. */
const LOOK_UP_MS = 5_000
/** As many links in a row as systems follow. */
const MAX_LINKS = 40

export type UsedFolder = {
  path: string
  /** The same place without the links above it. */
  realPath: string
  record: WorkerFolderRecord
}

export type WorkerFolderUses = {
  /** Looks up where every place listed by now leads, each once. */
  lookUp: () => Promise<void>
  /** Whether anything but its own workspace, still on it, is listed at the folder or in it. Also true for
   *  every folder once a listed place can't be told, and for a place listed since the last `lookUp`. */
  isListed: (folder: UsedFolder) => boolean
}

export function workerFolderUses(store: RuntimeStore, root: WorkerFolderRoot): WorkerFolderUses {
  /** Where each place on this computer leads. */
  const leads = new Map<string, string>()
  /** Null once anything can't be told. */
  let others: readonly ListedPlace[] | null | undefined

  const own = (isLeftOut: (workspace: { id: string; folderPath: string }) => boolean) =>
    listedPlaces(
      new Map<string, unknown>([
        [
          'folderWorkspaces',
          (store.getFolderWorkspaces?.() ?? []).filter((one) => !isLeftOut(one))
        ],
        ['repos', store.getRepos()],
        ['projectGroups', store.getProjectGroups?.() ?? []],
        ['worktreeMeta', store.getAllWorktreeMeta()]
      ])
    )

  const lookUp = async (): Promise<void> => {
    if (others === undefined) {
      others = await readOtherProfilePlaces(root.profileId, root.userData)
    }
    const mine = own(() => false)
    for (const { path, isLocal } of (others && mine && [...mine, ...others]) ?? []) {
      if (isLocal && !leads.has(path)) {
        // One at a time, and none after one that hangs: each holds a thread all file access shares.
        const real = await withTimeout(whereItLeads(path), LOOK_UP_MS, null)
        if (real === null) {
          others = null
          break
        }
        leads.set(path, real)
      }
    }
  }

  const isListed = ({ path: at, realPath, record }: UsedFolder): boolean => {
    const mine = own(({ id, folderPath }) => id === record.workspaceId && folderPath === at)
    const isIn = (place: string): boolean =>
      isPathInsideOrEqual(at, place) || isPathInsideOrEqual(realPath, place)
    return (
      !others ||
      !mine ||
      [...mine, ...others].some(({ path, isLocal }) => {
        const real = isLocal ? leads.get(path) : path
        return real === undefined || isIn(path) || isIn(real)
      })
    )
  }

  return { lookUp, isListed }
}

/** Where a path really is, its links followed, also when the end of it is gone. Null when it can't be told. */
async function whereItLeads(path: string, links = MAX_LINKS): Promise<string | null> {
  const inWsl = process.platform === 'win32' ? parseWslUncPath(path) : null
  if (inWsl) {
    // Windows follows no Linux link, so only the drives a distro mounts are outside its own disk. Asking
    // the distro itself would start it.
    const drive = wslUncDrivePathToWindows(path, inWsl.distro)
    return drive ? whereItLeads(drive, links) : path
  }
  try {
    return await realpath(path)
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(errnoCodeOrUnknown(error)) || links === 0) {
      return null
    }
  }
  const above = dirname(path)
  if (above === path) {
    return path
  }
  const real = await whereItLeads(above, links)
  if (real === null) {
    return null
  }
  const at = join(real, basename(path))
  const link = await readlink(at).catch(() => null)
  return link === null ? at : whereItLeads(resolve(real, link), links - 1)
}
