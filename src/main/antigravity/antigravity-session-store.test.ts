import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC as spec } from './antigravity-acp-launch-spec'
import { antigravityAgyKnotportAccountHome } from './antigravity-agy-knotport-home'
import { antigravitySessionSlot, deleteAntigravitySessionSlot } from './antigravity-session-store'
import { resolveAntigravityBrainDir } from './antigravity-brain-paths'
import { hasConversation } from './antigravity-session-migration'

let home: string
let canonical: string
beforeEach(async () => {
  home = await fs.mkdtemp(join(tmpdir(), 'agy-storage-'))
  canonical = join(home, '.gemini', 'antigravity-cli')
  await fs.mkdir(join(canonical, 'conversations'), { recursive: true })
})
afterEach(async () => fs.rm(home, { recursive: true, force: true }))

const input = (sessionId: string) => ({
  sessionId,
  dataDirectory: home,
  env: { HOME: home, USERPROFILE: home },
  prefixArgs: [],
  args: ['acp'],
  assertCurrent: () => {}
})
const slot = (id: string) => antigravitySessionSlot(home, id)
const db = (store: string, id: string) => join(store, 'conversations', `${id}.db`)
const put = async (store: string, id: string) => {
  await fs.writeFile(db(store, id), 'original')
  await fs.writeFile(`${db(store, id)}-wal`, 'wal')
  await fs.mkdir(join(store, 'brain', id), { recursive: true })
  await fs.writeFile(join(store, 'brain', id, 'history'), 'transcript')
}

it('rolls back an aborted migration and resumes only a committed private snapshot', async () => {
  await put(canonical, 'previous')
  await put(canonical, 'unrelated')
  const launch = { ...input('../chat'), resumeNativeId: 'previous' }
  const { store, gemini } = slot(launch.sessionId)
  const first = await spec.prepareSessionStore(launch)
  expect(resolveAntigravityBrainDir({ ...launch, args: first.args })).toBe(join(store, 'brain'))
  expect(await fs.readFile(join(store, 'brain', 'previous', 'history'), 'utf8')).toBe('transcript')
  expect(await fs.readFile(`${db(store, 'previous')}-wal`, 'utf8')).toBe('wal')
  expect(await hasConversation(store, 'unrelated')).toBe(false)
  expect(await hasConversation(store, 'previous')).toBe(false)
  await expect(spec.prepareSessionStore(launch)).rejects.toThrow('already in use')
  await first.discardMigration()
  await first.release()
  await expect(fs.stat(db(store, 'previous'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(fs.stat(join(store, 'brain', 'previous'))).rejects.toMatchObject({ code: 'ENOENT' })
  const second = await spec.prepareSessionStore(launch)
  await second.commitMigration()
  await fs.writeFile(db(store, 'previous'), 'continued')
  await second.release()
  const last = await spec.prepareSessionStore(launch)
  expect(await fs.readFile(db(store, 'previous'), 'utf8')).toBe('continued')
  await last.release()
  await deleteAntigravitySessionSlot(home, launch.sessionId)
  await expect(fs.stat(gemini)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readFile(db(canonical, 'previous'), 'utf8')).toBe('original')
})

it('refuses traversal and symlinked destinations without modifying the account', async () => {
  await expect(
    spec.prepareSessionStore({ ...input('a'), resumeNativeId: '../outside' })
  ).rejects.toThrow('Invalid')
  await fs.symlink(canonical, slot('b').gemini, 'junction')
  await expect(spec.prepareSessionStore(input('b'))).rejects.toThrow('Invalid')
  await deleteAntigravitySessionSlot(home, 'b')
  expect((await fs.stat(canonical)).isDirectory()).toBe(true)
})

it('refreshes login copies, isolates key and platform sessions, and drops secrets on exit', async () => {
  const token = 'antigravity-oauth-token'
  const path = join(slot('a').store, token)
  const accountHome = antigravityAgyKnotportAccountHome(home)
  const managed = spec.hostBackend.specFor(accountHome)!
  expect(managed.prepareSessionStore).toBe(spec.prepareSessionStore)
  expect(managed.prepareCopyStore).toBe(spec.prepareCopyStore)
  for (const method of [
    'oauth-personal',
    'oauth-business',
    'gemini-api-key',
    'agent-platform'
  ] as const) {
    const google = method.startsWith('oauth')
    const snapshot = JSON.stringify({ method })
    await fs.writeFile(join(canonical, token), snapshot)
    const active = await managed.prepareSessionStore!({
      ...input('a'),
      accountHome,
      antigravityChatAuth: { method, gcpProject: 'test', gcpLocation: 'global' },
      args: managed.args({ fullAccess: false, pluginDirs: [] })
    })
    expect(active.args).toEqual(['acp', ...slot('a').args])
    if (google) {
      expect(await fs.readFile(path, 'utf8')).toBe(snapshot)
      await fs.writeFile(path, 'changed privately')
    } else {
      await expect(fs.stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    }
    await active.release()
    await expect(fs.stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(join(canonical, token), 'utf8')).toBe(snapshot)
  }
  await fs.unlink(join(canonical, token))
  const loggedOut = await spec.prepareSessionStore(input('a'))
  await expect(fs.stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  await loggedOut.release()
})

it('publishes only an explicit CLI copy without changing the live parent', async () => {
  const live = await spec.prepareSessionStore(input('parent'))
  const parent = slot('parent').store
  await put(parent, 'previous')
  const copy = await spec.prepareCopyStore({
    ...input('parent'),
    providerSessionId: 'previous'
  })
  const scratch = join(copy.args[2]!, copy.args[4]!)
  expect(await hasConversation(scratch, 'previous')).toBe(true)
  await fs.writeFile(db(scratch, 'previous'), 'fork scratch')
  await put(scratch, 'copied')
  await copy.finalize('copied')
  await copy.cleanup()
  const dest = canonical
  expect(await hasConversation(dest, 'copied')).toBe(true)
  expect(await hasConversation(dest, 'previous')).toBe(false)
  expect(await fs.readFile(db(parent, 'previous'), 'utf8')).toBe('original')
  await expect(fs.stat(scratch)).rejects.toMatchObject({ code: 'ENOENT' })
  await live.release()
})

it('does not inherit unconditional permission from the source settings', async () => {
  const settings = { toolPermission: 'always-proceed', model: 'fixture' }
  await fs.writeFile(join(canonical, 'settings.json'), JSON.stringify(settings))
  const active = await spec.prepareSessionStore(input('ask'))
  expect(JSON.parse(await fs.readFile(join(slot('ask').store, 'settings.json'), 'utf8'))).toEqual({
    model: 'fixture'
  })
  await active.release()
  expect(JSON.parse(await fs.readFile(join(canonical, 'settings.json'), 'utf8'))).toEqual(settings)
})
