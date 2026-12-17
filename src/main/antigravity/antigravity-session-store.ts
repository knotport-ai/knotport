import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  isNativeChatScratchFolderName,
  nativeChatScratchFolderName
} from '../native-chat/conversation-files/native-chat-scratch-folder'
import { entry, privateDirectory } from './antigravity-session-migration'
import { readBoundedUserFile } from './antigravity-knotport-home-config-sync'
import { copyAgyLoginIntoAppDataDir } from './agy-login-copy'
import { copyAntigravityUserRules, linkAntigravityUserSkills } from './antigravity-chat-user-skills'

export function antigravitySessionSlot(dataDirectory: string, sessionId: string, scratch = false) {
  return slotPaths(dataDirectory, (scratch ? 'copy-' : '') + nativeChatScratchFolderName(sessionId))
}
function slotPaths(dataDirectory: string, key: string) {
  const root = resolve(dataDirectory, 'antigravity-sessions')
  const gemini = join(root, key)
  // agy joins the app data flag beneath its Gemini directory, even for absolute arguments.
  const app = `chat-${key}`
  const store = join(gemini, app)
  return {
    root,
    gemini,
    store,
    app,
    owner: join(root, `.${key}.owner`),
    args: ['--gemini-dir', gemini, '--app-data-dir', app]
  }
}

type Slot = ReturnType<typeof antigravitySessionSlot>
const active = new Set<string>()
const closing = new Map<string, Promise<void>>()

const recovering = new Map<string, Promise<void>>()

// An inaccessible process or a reused PID is never proof of exit.
function gone(pid: unknown) {
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH'
  }
}
async function abandoned(owner: string) {
  if (!(await entry(owner))?.isFile()) {
    return false
  }
  const saved: unknown = JSON.parse(await fs.readFile(owner, 'utf8'))
  return (
    !!saved &&
    typeof saved === 'object' &&
    (('retired' in saved && saved.retired === true) ||
      ('host' in saved && gone(saved.host) && (!('child' in saved) || gone(saved.child))))
  )
}

async function sweep(dataDirectory: string, root: string) {
  if (!(await entry(root))?.isDirectory()) {
    return
  }
  const failures: unknown[] = []
  for (const dir of await fs.readdir(root, { withFileTypes: true })) {
    const scratch = dir.name.startsWith('copy-')
    if (
      !dir.isDirectory() ||
      !isNativeChatScratchFolderName(scratch ? dir.name.slice(5) : dir.name)
    ) {
      continue
    }
    const slot = slotPaths(dataDirectory, dir.name)
    try {
      if (active.has(slot.gemini) || !(await abandoned(slot.owner))) {
        continue
      }
      await (scratch
        ? fs.rm(slot.gemini, { recursive: true, force: true, maxRetries: 3 })
        : stripSlotLogin(slot))
      await fs.unlink(slot.owner)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length) {
    throw new AggregateError(failures, 'Antigravity slot recovery failed')
  }
}

export function recoverAntigravitySessionStores(dataDirectory: string) {
  const root = resolve(dataDirectory, 'antigravity-sessions')
  const pending = recovering.get(root)
  if (pending) {
    return pending
  }
  const task = sweep(dataDirectory, root).finally(() => recovering.delete(root))
  recovering.set(root, task)
  return task
}

/** Hold the slot through child exit, including failed starts and asynchronous secret removal. */
export async function reserveSlot(slot: Slot) {
  await recovering.get(slot.root)?.catch(() => undefined)
  await closing.get(slot.gemini)
  if (active.has(slot.gemini)) {
    throw new Error('Antigravity session storage is already in use')
  }
  active.add(slot.gemini)
  try {
    await privateDirectory(slot.root)
    if (await entry(slot.owner)) {
      if (!(await abandoned(slot.owner))) {
        throw new Error('Antigravity session storage has a live or unknown owner')
      }
      await fs.unlink(slot.owner)
    }
    await fs.writeFile(slot.owner, JSON.stringify({ host: process.pid }), {
      flag: 'wx',
      mode: 0o600
    })
  } catch (error) {
    active.delete(slot.gemini)
    throw error
  }
  let done: Promise<void> | undefined
  let writing: Promise<void> | undefined
  const recordChild = async (child: number) => {
    if (done) {
      throw new Error('Antigravity exited before storage handoff')
    }
    const temp = `${slot.owner}.${randomUUID()}`
    writing = fs
      .writeFile(temp, JSON.stringify({ host: process.pid, child }), { flag: 'wx', mode: 0o600 })
      .then(() => fs.rename(temp, slot.owner))
      .finally(() => fs.rm(temp, { force: true }))
    await writing
  }
  const finish = (cleanup: () => Promise<void>) => {
    if (!done) {
      done = (async () => {
        await writing?.catch(() => undefined)
        try {
          await cleanup()
        } catch (error) {
          // Exit is proven but cleanup must be retried by recovery or the next launch.
          await fs.writeFile(slot.owner, JSON.stringify({ retired: true }), { mode: 0o600 })
          throw error
        }
        await fs.rm(slot.owner, { force: true })
      })().finally(() => {
        active.delete(slot.gemini)
        closing.delete(slot.gemini)
      })
      closing.set(slot.gemini, done)
    }
    return done
  }
  return { finish, recordChild }
}

export async function deleteAntigravitySessionSlot(dataDirectory: string, sessionId: string) {
  const slot = antigravitySessionSlot(dataDirectory, sessionId)
  const { finish } = await reserveSlot(slot)
  await finish(async () => {
    if ((await entry(slot.root))?.isDirectory()) {
      await fs.rm(slot.gemini, { recursive: true, force: true, maxRetries: 3 })
    }
  })
}

async function refreshFile(source: string, target: string) {
  const stat = await entry(source)
  if (!stat?.isFile()) {
    await fs.rm(target, { force: true })
    return
  }
  const temp = `${target}.${randomUUID()}`
  try {
    await fs.copyFile(source, temp, constants.COPYFILE_EXCL)
    await fs.chmod(temp, 0o600)
    await fs.rename(temp, target)
  } finally {
    await fs.rm(temp, { force: true })
  }
}

export async function stripSlotLogin({ root, gemini, store }: Slot) {
  for (const path of [root, gemini]) {
    if (!(await entry(path))?.isDirectory()) {
      return
    }
  }
  const clear = async (dir: string, names: string[]) => {
    if (!(await entry(dir))?.isDirectory()) {
      return
    }
    const temp = (await fs.readdir(dir).catch(() => [])).filter((name) =>
      names.some(
        (base) =>
          name.startsWith(`${base}.`) && (/\.[a-f0-9-]{36}$/.test(name) || name.endsWith('.tmp'))
      )
    )
    const removed = await Promise.allSettled(
      [...names, ...temp].map((name) => fs.rm(join(dir, name), { force: true }))
    )
    const failures = removed.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : []
    )
    if (failures.length) {
      throw new AggregateError(failures, 'Unable to remove all login files')
    }
  }
  const results = await Promise.allSettled([
    clear(store, ['antigravity-oauth-token', 'settings.json', 'mcp_oauth_tokens.json']),
    entry(store).then((info) =>
      info?.isDirectory() ? clear(join(store, 'cache'), ['acp-auth-state.json']) : undefined
    ),
    clear(join(gemini, 'config'), ['config.json'])
  ])
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  )
  if (failures.length) {
    throw new AggregateError(failures, 'Antigravity credential cleanup failed')
  }
}

export async function prepareSlot(
  slot: Slot,
  context: {
    home: string
    canonical: string
    userHome: string
    google: boolean
  }
) {
  const { root, gemini, store } = slot
  const { home, canonical, userHome, google } = context
  for (const path of [
    root,
    gemini,
    store,
    join(gemini, 'config'),
    join(store, 'cache'),
    join(store, 'conversations'),
    join(store, 'brain')
  ]) {
    await privateDirectory(path)
  }
  await stripSlotLogin(slot)
  await refreshFile(join(home, 'config', 'config.json'), join(gemini, 'config', 'config.json'))
  // Only the verified launch may grant unattended access. Preserve account and model settings.
  const settings = await readBoundedUserFile(join(canonical, 'settings.json'))
  if (settings) {
    const config: unknown = JSON.parse(settings.toString('utf8').replace(/^\uFEFF/, ''))
    if (
      config &&
      typeof config === 'object' &&
      'toolPermission' in config &&
      config.toolPermission === 'always-proceed'
    ) {
      Reflect.deleteProperty(config, 'toolPermission')
    }
    await fs.writeFile(join(store, 'settings.json'), JSON.stringify(config), {
      mode: 0o600,
      flag: 'wx'
    })
  }
  for (const name of [
    'installation_id',
    'mcp_oauth_tokens.json',
    join('cache', 'antigravity-keyring-unavailable')
  ]) {
    await refreshFile(join(canonical, name), join(store, name))
  }
  await copyAntigravityUserRules(gemini, userHome)
  await linkAntigravityUserSkills(gemini, userHome, process.platform, [
    [['skills'], ['skills']],
    [
      ['config', 'skills'],
      ['config', 'skills']
    ],
    [
      [slot.app, 'skills'],
      ['antigravity-cli', 'skills']
    ]
  ])
  const login = await copyAgyLoginIntoAppDataDir(store, userHome, google)
  if (login !== true) {
    throw new Error('Antigravity login is unavailable or changing. Try again.')
  }
}
