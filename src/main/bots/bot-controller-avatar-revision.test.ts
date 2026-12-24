import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeTestStores,
  createStore,
  readPersistedState,
  testState
} from '../persistence/persistence-test-harness'
import type { Store } from '../persistence/loading-store/store'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { BotController } from './bot-controller'
import { botsRootFolder, localBotHomeFilesystem } from './bot-home'

/** A PNG header for a square image; `salt` changes the bytes without changing the size. */
function squarePng(size: number, salt = 0): Uint8Array {
  const bytes = new Uint8Array(32)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(bytes.buffer).setUint32(16, size)
  new DataView(bytes.buffer).setUint32(20, size)
  bytes[31] = salt
  return bytes
}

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

describe('BotController', () => {
  let store: Store
  let bots: BotController
  const botsRoot = () => botsRootFolder()

  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'knotport-bots-profile-'))
    osHome.dir = mkdtempSync(join(tmpdir(), 'knotport-bots-home-'))
    store = createStore()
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

  it('persists a fresh GitHub issue grant when the same repository is selected again', async () => {
    const bot = await bots.create({ name: 'Reviewer' })
    await closeTestStores()
    store = createStore()
    expect(store.getBots().find(({ id }) => id === bot.id)?.projectGitHubIssueRepo).toBeUndefined()
    const projectGitHubIssueRepo = {
      projectId: 'project',
      repoId: 'repo',
      repository: 'fixture/repo'
    }
    const first = await bots.update(bot.id, { projectId: 'project', projectGitHubIssueRepo })
    const renamed = await bots.update(bot.id, { name: 'Scout' })
    expect(renamed.projectGitHubIssueRepo).toEqual(first.projectGitHubIssueRepo)
    expect(first.projectGitHubIssueRepo?.grantId).toEqual(expect.any(String))

    const cleared = await bots.update(bot.id, { projectGitHubIssueRepo: null })
    expect(cleared.projectGitHubIssueRepo).toBeNull()
    expect(
      readPersistedState().bots?.find(({ id }) => id === bot.id)?.projectGitHubIssueRepo
    ).toBeNull()
    await closeTestStores()
    store = createStore()
    expect(store.getBots().find(({ id }) => id === bot.id)?.projectGitHubIssueRepo).toBeNull()
    const restored = await bots.update(bot.id, { projectGitHubIssueRepo })
    expect(restored.projectGitHubIssueRepo).toMatchObject(projectGitHubIssueRepo)
    expect(restored.projectGitHubIssueRepo?.grantId).toEqual(expect.any(String))
    expect(restored.projectGitHubIssueRepo?.grantId).not.toBe(first.projectGitHubIssueRepo?.grantId)
    expect(
      readPersistedState().bots?.find(({ id }) => id === bot.id)?.projectGitHubIssueRepo
    ).toEqual(restored.projectGitHubIssueRepo)
  })

  describe('avatar revision', () => {
    it('bumps on every picture write, the same value again included, and not on a rename', async () => {
      const bot = await bots.create({ name: 'Reviewer' })
      expect(bot.avatarRevision).toBeUndefined()

      expect((await bots.setAvatarImage(bot.id, squarePng(512))).avatarRevision).toBe(1)
      expect((await bots.update(bot.id, { avatar: null })).avatarRevision).toBe(2)
      expect((await bots.update(bot.id, { avatar: null })).avatarRevision).toBe(3)
      expect((await bots.update(bot.id, { name: 'Scout' })).avatarRevision).toBe(3)
    })

    it("recovers an upload from the home's bot.json when the profile lost its last save", async () => {
      const bot = await bots.create({ name: 'Reviewer' })
      const saved = await bots.setAvatarImage(bot.id, squarePng(512))
      expect(
        JSON.parse(readFileSync(join(botsRoot(), 'reviewer', 'bot.json'), 'utf8')).avatarRevision
      ).toBe(1)
      // The profile's debounced write never happened: the record is back where it was.
      store.saveBot(bot)

      const next = await bots.update(bot.id, { paused: true })
      expect(next).toMatchObject({ avatar: saved.avatar, avatarRevision: 1, paused: true })
      expect(await bots.readAvatarImage(bot.id)).toEqual(Buffer.from(squarePng(512)))
    })

    it('keeps a moving drawing with the picture it belongs to, and only that one', async () => {
      const bot = await bots.create({ name: 'Reviewer' })
      const svg =
        '<svg viewBox="0 0 120 120"><g data-anim="head"><circle cx="60" cy="60" r="40" fill="#EEEEEE"/><g data-anim="eyes"><circle cx="45" cy="60" r="5" fill="#222222"/><circle cx="75" cy="60" r="5" fill="#222222"/></g></g></svg>'
      const still = await bots.setAvatarImage(bot.id, squarePng(512))
      const drawn = await bots.setAvatarImage(bot.id, squarePng(512), svg)
      expect(drawn.avatar).not.toBe(still.avatar)
      expect(await bots.readAvatarDrawing(bot.id)).toContain('data-anim="eyes"')

      const file = join(botsRoot(), 'reviewer', 'avatar-drawing.json')
      const stored = JSON.parse(readFileSync(file, 'utf8'))
      writeFileSync(file, JSON.stringify({ ...stored, svg: '<svg><script>1</script></svg>' }))
      expect(await bots.readAvatarDrawing(bot.id)).toBeNull()

      writeFileSync(file, JSON.stringify(stored))
      await bots.setAvatarImage(bot.id, squarePng(512, 1))
      expect(await bots.readAvatarDrawing(bot.id)).toBeNull()
    })

    it('refuses a drawing that is not one', async () => {
      const bot = await bots.create({ name: 'Reviewer' })
      await expect(bots.setAvatarImage(bot.id, squarePng(512), 'not a drawing')).rejects.toThrow(
        'bot_avatar_invalid'
      )
      expect(await bots.readAvatarDrawing(bot.id)).toBeNull()
    })
  })
})
