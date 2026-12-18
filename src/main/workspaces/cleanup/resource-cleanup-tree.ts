import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readdir, realpath, rename, rm, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'

export type DisposableTree = {
  path: string
  bytes: number
  fingerprint: string
}

/** Only ordinary, single-owner trees on one filesystem are disposable. */
export async function inspectDisposableTree(path: string): Promise<DisposableTree | null> {
  const uid = process.getuid?.()
  if (uid === undefined || (await realpath(path)) !== path) {
    return null
  }
  const root = await lstat(path, { bigint: true })
  const parent = await lstat(dirname(path), { bigint: true })
  if (!root.isDirectory() || parent.dev !== root.dev) {
    return null
  }
  const hash = createHash('sha256')
  let bytes = 0
  const pending = ['']
  let visited = 0
  while (pending.length) {
    const relative = pending.pop()!
    const file = join(path, relative)
    const info = await lstat(file, { bigint: true })
    if (
      ++visited > 250_000 ||
      info.uid !== BigInt(uid) ||
      info.dev !== root.dev ||
      (!info.isDirectory() && (!info.isFile() || info.nlink !== 1n))
    ) {
      return null
    }
    // Directory rename changes its ctime. All descendants must still match exactly.
    hash.update(
      JSON.stringify([
        relative,
        String(info.ino),
        String(info.mtimeNs),
        relative ? String(info.ctimeNs) : '',
        String(info.size)
      ])
    )
    if (info.isFile()) {
      bytes += Number(info.size)
      continue
    }
    const names = await readdir(file)
    if (names.length + pending.length + visited > 250_000) {
      return null
    }
    for (const name of names.sort()) {
      if (['.git', '.hg', '.svn', '.env'].includes(name.toLowerCase())) {
        return null
      }
      pending.push(join(relative, name))
    }
  }
  return { path, bytes, fingerprint: hash.digest('hex') }
}

// Move the validated tree out of reach of builds before disposal. A replacement at the
// original path is never deleted, and a changed tree is restored whenever the slot is free.
export async function disposeVerifiedTree(
  tree: DisposableTree,
  verify: () => Promise<boolean>,
  beforeDelete?: () => Promise<boolean>
): Promise<boolean> {
  const parent = dirname(tree.path)
  if ((await realpath(parent)) !== parent || !(await verify())) {
    return false
  }
  const stage = await mkdtemp(join(parent, '.knotport-dispose-'))
  const moved = join(stage, 'cache')
  let restore = false
  try {
    if ((await realpath(parent)) !== parent) {
      return false
    }
    await rename(tree.path, moved)
    restore = true
    if ((await inspectDisposableTree(moved))?.fingerprint !== tree.fingerprint) {
      return false
    }
    if (beforeDelete && !(await beforeDelete())) {
      return false
    }
    await rm(moved, { recursive: true })
    restore = false
    return true
  } finally {
    if (restore) {
      const missing = await lstat(tree.path).then(() => false, isDefinitiveAbsence)
      if (missing && (await realpath(parent)) === parent) {
        await rename(moved, tree.path)
      }
    }
    await rmdir(stage).catch(() => undefined)
  }
}
