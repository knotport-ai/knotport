import { constants } from 'node:fs'
import { copyFile, lstat, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isDefinitiveAbsence } from '../../../../shared/errors/definitive-filesystem-absence'
import { execFileCapture } from '../../command-runner/process-capture/exec-file-capture'
import { createCacheStage } from '../worktree-cache-staging'

async function absent(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return false
  } catch (error) {
    return isDefinitiveAbsence(error)
  }
}

export function cacheCloneCommand(platform: NodeJS.Platform): string[] | undefined {
  if (platform === 'darwin') {
    return ['-c', '-R', '-P']
  }
  return platform === 'linux' ? ['--reflink=auto', '-R', '-P'] : undefined
}

// A cache miss is harmless. Never merge into an existing tree.
export async function cloneWorktreeCache(
  repo: string,
  worktree: string,
  relative: string,
  signal?: AbortSignal
): Promise<boolean> {
  const args = cacheCloneCommand(process.platform)
  if (
    !args ||
    !/^(?:[a-zA-Z0-9_-]+\/)*(?:target|out|\.cache|build|dist|\.next|\.turbo)$/.test(relative)
  ) {
    return false
  }
  let stage: string | undefined
  try {
    const source = join(await realpath(repo), relative)
    const destination = join(await realpath(worktree), relative)
    const parent = dirname(destination)
    const sourceInfo = await lstat(source)
    if (
      !sourceInfo.isDirectory() ||
      (await realpath(source)) !== source ||
      (await realpath(parent)) !== parent ||
      !(await absent(destination)) ||
      sourceInfo.dev !== (await lstat(parent)).dev
    ) {
      return false
    }
    stage = await createCacheStage()
    if ((await lstat(stage)).dev !== sourceInfo.dev) {
      return false
    }
    const cloned = join(stage, '.cache')
    const options = { timeout: 10_000, signal, spawnOnWorkerThread: true, terminationBarrier: true }
    // Darwin's cp can fall back to full copies. Only use it on a verified APFS volume.
    if (process.platform === 'darwin') {
      const mount = await execFileCapture('/bin/df', ['-T', 'apfs', source], options)
      if (!mount.stdout.toString().trim()) {
        return false
      }
    } else {
      // Never attempt GNU auto on a volume without working reflinks.
      const probe = join(stage, '.tmp')
      await writeFile(probe, 'probe')
      await copyFile(probe, join(stage, 'out'), constants.COPYFILE_FICLONE_FORCE)
    }
    await execFileCapture('/bin/cp', [...args, source, cloned], options)
    // A link inside a build cache could redirect a subsequent build back into the source.
    const { stdout } = await execFileCapture(
      '/usr/bin/find',
      [cloned, '!', '-type', 'd', '!', '-type', 'f', '-print', '-quit'],
      options
    )
    if (
      stdout.length ||
      signal?.aborted ||
      (await realpath(parent)) !== parent ||
      !(await absent(destination))
    ) {
      return false
    }
    await rename(cloned, destination)
    return true
  } catch {
    return false
  } finally {
    if (stage) {
      await rm(stage, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
