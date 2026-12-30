import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { BotController } from './bot-controller'
import { botsRootFolder, localBotHomeFilesystem } from './bot-home'

const osHome = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  homedir: () => osHome.dir
}))
vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: vi.fn(() => []),
  sshConfigHostsToTargets: vi.fn(() => [])
}))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))

let bots: BotController
beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'knotport-bots-profile-'))
  osHome.dir = mkdtempSync(join(tmpdir(), 'knotport-bots-home-'))
  const store = createStore()
  const projectGroups = new RuntimeProjectGroupController({
    getStore: () => store,
    resolveRepo: vi.fn(),
    notifyReposChanged: vi.fn(),
    resolveFolderConnectionId: () => null,
    teardownFolderWorkspacePtys: vi.fn(async () => undefined),
    acquireFileWatcherRemoval: vi.fn(async () => ({ finish: async () => undefined })),
    cleanupRemovedFolderWorkspaceState: vi.fn(),
    emitWorktreeLifecycle: vi.fn()
  })
  bots = new BotController({
    getStore: () => store,
    notifyBotsWritten: vi.fn(),
    createFolderWorkspace: async (input) =>
      (await projectGroups.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace: vi.fn(async () => undefined),
    deleteBotAutomations: vi.fn(async () => undefined),
    leaveBotGroups: vi.fn(async () => {}),
    botsRoot: () => botsRootFolder(),
    slackIconsRoot: () => join(testState.dir, 'bot-slack-icons'),
    filesystem: localBotHomeFilesystem,
    forgetBot: vi.fn()
  })
})
afterEach(async () => {
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
  rmSync(osHome.dir, { recursive: true, force: true })
})

/** Something that is done when the test says so. */
function pending() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { promise, done: resolve }
}

it('lets no bot change, move Home or go while work that relies on it runs, and then does it', async () => {
  const bot = await bots.create({ name: 'Sync' })
  const writing = pending()
  const now = () => {
    const { paused, chatSessionId } = bots.list().find(({ id }) => id === bot.id) ?? {}
    return { paused: paused ?? false, chatSessionId }
  }
  const before = now()
  const seen: ReturnType<typeof now>[] = []
  const held = bots.serialize(async () => {
    seen.push(now())
    await writing.promise
    seen.push(now())
    return 'written'
  })
  const changes = [
    bots.update(bot.id, { paused: true }),
    bots.setHome(bot.id, 'owner', 'another-home'),
    bots.delete({ botId: bot.id })
  ]
  // Long enough for any of them to have been written, were it not waiting.
  await vi.waitFor(() => expect(seen).toHaveLength(1))
  await new Promise((resolve) => setImmediate(resolve))
  writing.done()
  expect(await held).toBe('written')
  expect(seen).toEqual([before, before])
  await Promise.all(changes)
  expect(bots.list().some(({ id }) => id === bot.id)).toBe(false)
})

it('waits for a change that came first, and goes on after work that failed', async () => {
  const bot = await bots.create({ name: 'Sync' })
  const changing = bots.update(bot.id, { paused: true })
  await expect(
    bots.serialize(async () => {
      expect(bots.list().find(({ id }) => id === bot.id)?.paused).toBe(true)
      throw new Error('no room')
    })
  ).rejects.toThrow('no room')
  await changing
  await bots.update(bot.id, { paused: false })
  expect(bots.list().find(({ id }) => id === bot.id)?.paused).toBe(false)
})
