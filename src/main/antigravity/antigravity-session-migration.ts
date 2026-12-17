import { constants } from 'node:fs'
import * as fs from 'node:fs/promises'
import { basename, join, dirname } from 'node:path'
import { readSwarmMembersFile } from './antigravity-swarm-members'
import { isMissingFsError, isSafeAntigravityConversationId } from './antigravity-brain-paths'

export const entry = (path: string) =>
  fs.lstat(path).catch((error: unknown) => {
    if (isMissingFsError(error)) {
      return null
    }
    throw error
  })

export async function privateDirectory(path: string) {
  await fs.mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') {
      throw error
    }
  })
  if (!(await fs.lstat(path)).isDirectory()) {
    throw new Error('Invalid Antigravity storage directory')
  }
}

function conversation(store: string, id: string) {
  if (!isSafeAntigravityConversationId(id)) {
    throw new Error('Invalid Antigravity conversation ID')
  }
  const db = join(store, 'conversations', `${id}.db`)
  return { db, marker: `${db}.migrating`, brain: join(store, 'brain', id) }
}

export async function hasConversation(store: string, id: string) {
  const { db, marker } = conversation(store, id)
  return Boolean((await entry(db))?.isFile() && !(await entry(marker)))
}

// SQLite rebuilds the shared-memory index. Copy only durable files and reject a moving snapshot.
const sidecars = ['-shm', '-wal', '-journal']
const suffixes = ['-wal', '-journal', '']
async function snapshot(db: string) {
  return Promise.all(
    suffixes.map(async (suffix) => {
      const stat = await entry(db + suffix)
      if (stat && !stat.isFile()) {
        throw new Error('Invalid Antigravity database')
      }
      return stat && [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/')
    })
  )
}

async function copyTree(source: string, destination: string, check: () => void) {
  const info = await entry(source)
  if (!info?.isDirectory()) {
    return
  }
  await fs.cp(source, destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: async (path) => {
      check()
      const stat = await fs.lstat(path)
      return stat.isDirectory() || stat.isFile()
    }
  })
}

async function childIds(brain: string, id: string) {
  const generated = join(brain, '.system_generated')
  const agents = await fs.readdir(join(generated, 'subagents')).catch(() => [])
  const swarm = await readSwarmMembersFile(
    join(generated, 'swarm', 'members.json'),
    { size: 0, mtimeMs: 0 },
    true
  )
  return new Set(
    [
      id,
      ...agents.filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)),
      ...(swarm?.members.map((member) => member.id) ?? [])
    ].filter(isSafeAntigravityConversationId)
  )
}

// Keep a second link to each published inode until commit. Even after a crash the staged
// tree proves ownership without trusting a list of paths that another writer may now own.
async function sameFile(a: string, b: string) {
  const identity = (path: string) =>
    fs.lstat(path, { bigint: true }).catch((error: unknown) => {
      if (isMissingFsError(error)) {
        return null
      }
      throw error
    })
  const [left, right] = await Promise.all([identity(a), identity(b)])
  return !!(
    left?.isFile() &&
    right?.isFile() &&
    left.ino &&
    left.ino === right.ino &&
    left.dev === right.dev
  )
}

async function publishTree(source: string, target: string, check: () => void) {
  check()
  await fs.mkdir(target, { mode: 0o700 })
  const stat = await fs.lstat(target, { bigint: true })
  await fs.writeFile(join(source, '.directory-owner'), `${stat.dev}:${stat.ino}`, {
    flag: 'wx',
    mode: 0o600
  })
  for (const file of await fs.readdir(source, { withFileTypes: true })) {
    if (file.name === '.directory-owner') {
      continue
    }
    const src = join(source, file.name)
    const dst = join(target, file.name)
    if (file.isDirectory()) {
      await publishTree(src, dst, check)
    } else if (file.isFile()) {
      await fs.link(src, dst)
    }
  }
}

async function rollbackTree(source: string, target: string) {
  const stat = await fs.lstat(target, { bigint: true }).catch(() => null)
  if (!stat?.isDirectory() || !stat.ino) {
    return
  }
  const proof = join(source, '.directory-owner')
  if (
    !(await entry(proof))?.isFile() ||
    (await fs.readFile(proof, 'utf8')) !== `${stat.dev}:${stat.ino}`
  ) {
    return
  }
  for (const file of await fs.readdir(source, { withFileTypes: true })) {
    const src = join(source, file.name)
    const dst = join(target, file.name)
    if (file.isDirectory()) {
      await rollbackTree(src, dst)
    } else if (await sameFile(src, dst)) {
      await fs.unlink(dst)
    }
  }
  // A child or competing writer may have added its own files.
  await fs.rmdir(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') {
      throw error
    }
  })
}

function transaction(destination: string, id: string, stage: string, privateSlot: boolean) {
  const to = conversation(destination, id)
  const marker = join(stage, 'marker')
  const finish = async (rollback: boolean) => {
    if (!(await sameFile(marker, to.marker))) {
      throw new Error('Antigravity migration ownership changed')
    }
    if (rollback) {
      // The private slot is reserved through child exit. Keep the main link as proof
      // until SQLite's new or replaced sidecars are safely out of the retry path.
      const owned = privateSlot && (await sameFile(join(stage, basename(to.db)), to.db))
      let quarantine: string | undefined
      for (const suffix of [...sidecars, '']) {
        const published = to.db + suffix
        if (await sameFile(join(stage, basename(published)), published)) {
          await fs.unlink(published)
        } else if (owned && suffix && (await entry(published))?.isFile()) {
          quarantine ??= await fs.mkdtemp(join(destination, '.agy-sidecars-'))
          await fs.rename(published, join(quarantine, basename(published)))
        }
      }
      for (const dir of await fs.readdir(join(stage, 'brain'), { withFileTypes: true })) {
        if (dir.isDirectory() && isSafeAntigravityConversationId(dir.name)) {
          await rollbackTree(
            join(stage, 'brain', dir.name),
            conversation(destination, dir.name).brain
          )
        }
      }
    }
    await fs.unlink(to.marker)
    // Unlinking the marker commits the transaction. A failed staging cleanup cannot undo it.
    await fs
      .rm(stage, { recursive: true, force: true, maxRetries: 3 })
      .catch(() => console.warn('Antigravity migration stage cleanup failed'))
  }
  return { commit: () => finish(false), discard: () => finish(true) }
}

async function recoverMigration(destination: string, id: string) {
  const { marker } = conversation(destination, id)
  if (!(await entry(marker))?.isFile()) {
    throw new Error('Invalid Antigravity migration marker')
  }
  const name = await fs.readFile(marker, 'utf8')
  if (!/^\.agy-stage-[a-zA-Z0-9]{6}$/.test(name)) {
    throw new Error('Unknown Antigravity migration owner')
  }
  const stage = join(dirname(marker), name)
  if (!(await entry(stage))?.isDirectory() || !(await entry(join(stage, 'brain')))?.isDirectory()) {
    throw new Error('Missing Antigravity migration stage')
  }
  await transaction(destination, id, stage, true).discard()
}

/** Prepare all files on the destination volume. Only a successful exclusive link exposes the database. */
export async function stageConversation(
  source: string,
  destination: string,
  id: string,
  check: () => void,
  privateSlot = true
) {
  const from = conversation(source, id)
  const to = conversation(destination, id)
  check()
  for (const folder of ['conversations', 'brain']) {
    await privateDirectory(join(destination, folder))
    const original = await entry(join(source, folder))
    if (original && !original.isDirectory()) {
      throw new Error('Invalid Antigravity source directory')
    }
  }
  if (await entry(to.marker)) {
    if (!privateSlot || !(await hasConversation(source, id))) {
      throw new Error('Antigravity migration source unavailable')
    }
    await recoverMigration(destination, id)
  }
  if (await entry(to.db)) {
    if (!(await hasConversation(destination, id))) {
      throw new Error('Invalid Antigravity session database')
    }
    return
  }
  const before = await snapshot(from.db)
  if (!before.at(-1)) {
    return
  }
  if (await entry(from.marker)) {
    throw new Error('Antigravity conversation migration in progress')
  }
  for (const suffix of sidecars) {
    if (await entry(to.db + suffix)) {
      throw new Error('Antigravity database sidecar already exists')
    }
  }
  const stage = await fs.mkdtemp(join(dirname(to.db), '.agy-stage-'))
  const pending = transaction(destination, id, stage, privateSlot)
  let published = false
  try {
    await fs.chmod(stage, 0o700)
    await privateDirectory(join(stage, 'brain'))
    for (const child of await childIds(from.brain, id)) {
      if (!(await entry(conversation(destination, child).brain))) {
        await copyTree(conversation(source, child).brain, join(stage, 'brain', child), check)
      }
    }
    for (const [index, suffix] of suffixes.entries()) {
      check()
      if (!before[index]) {
        continue
      }
      const file = join(stage, basename(to.db + suffix))
      await fs.copyFile(from.db + suffix, file, constants.COPYFILE_EXCL)
      await fs.chmod(file, 0o600)
    }
    if (JSON.stringify(before) !== JSON.stringify(await snapshot(from.db))) {
      throw new Error('Antigravity conversation changed during copy')
    }
    const marker = join(stage, 'marker')
    await fs.writeFile(marker, basename(stage), { flag: 'wx', mode: 0o600 })
    await fs.link(marker, to.marker)
    published = true
    for (const child of await fs.readdir(join(stage, 'brain'))) {
      await publishTree(join(stage, 'brain', child), conversation(destination, child).brain, check)
    }
    for (const [index, suffix] of suffixes.entries()) {
      if (!before[index]) {
        continue
      }
      check()
      await fs.link(join(stage, basename(to.db + suffix)), to.db + suffix)
    }
    return pending
  } catch (error) {
    await (published ? pending.discard() : fs.rm(stage, { recursive: true, force: true }))
    throw error
  }
}
