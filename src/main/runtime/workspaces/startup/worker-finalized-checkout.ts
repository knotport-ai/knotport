import { lstat, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  readGitAdminFile,
  resolveGitCommonDirectory
} from '../../../../shared/git/metadata/git-common-directory'
import { parseGitdirMarkerPayload } from '../../../../shared/git/metadata/gitdir-marker-payload'
import type { WorktreeStartupLaunch } from '../../../../shared/worktree/creation/launch-types'

export type BindWorkerStartupToWorktree = <T extends WorktreeStartupLaunch>(
  startup: T,
  worktreePath: string
) => Promise<T>

export async function bindFinalizedWorkerStartup(
  startup: WorktreeStartupLaunch,
  bind: BindWorkerStartupToWorktree,
  repoPath: string,
  checkout: { worktreePath: string; worktree: { path: string } }
) {
  const cwd = await verifyFinalizedWorkerCheckout(
    repoPath,
    checkout.worktreePath,
    checkout.worktree.path
  )
  return { cwd, startup: await bind(startup, cwd) }
}

/** Prove the checkout and its owning Git registration agree before giving the guard a cwd. */
export async function verifyFinalizedWorkerCheckout(
  repoPath: string,
  finalizedPath: string,
  recordedPath: string
): Promise<string> {
  const mismatch = () =>
    new Error('The worker checkout is missing or no longer matches the created worktree.')
  if (resolve(finalizedPath) !== resolve(recordedPath)) {
    throw mismatch()
  }
  try {
    const [root, repoRoot, checkout] = await Promise.all([
      lstat(finalizedPath),
      realpath(repoPath),
      realpath(finalizedPath)
    ])
    if (!root.isDirectory() || repoRoot === checkout) {
      throw mismatch()
    }
    const gitfile = join(checkout, '.git')
    const [marker, common] = await Promise.all([
      lstat(gitfile),
      resolveGitCommonDirectory(repoRoot)
    ])
    if (!marker.isFile() || !common) {
      throw mismatch()
    }
    const pointer = parseGitdirMarkerPayload((await readGitAdminFile(gitfile)) ?? '')
    if (!pointer) {
      throw mismatch()
    }
    const [admin, commonRoot] = await Promise.all([
      realpath(resolve(checkout, pointer)),
      realpath(common)
    ])
    const backlink = await readGitAdminFile(join(admin, 'gitdir'))
    if (
      dirname(admin) !== join(commonRoot, 'worktrees') ||
      !backlink ||
      (await realpath(resolve(admin, backlink.trim()))) !== gitfile
    ) {
      throw mismatch()
    }
    return checkout
  } catch {
    throw mismatch()
  }
}
