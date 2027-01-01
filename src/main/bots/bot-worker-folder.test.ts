// A bot's worker whose work belongs to no project gets a folder of its own in Knotport's app data: outside
// the bot's home, listed under it and without the bot's identity.
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { personWorkspaceKey } from '../../shared/workspace/identity/person-workspace-key'
import { testState } from '../persistence/persistence-test-harness'
import { workerFolderTarget } from '../runtime/rpc/methods/orchestration/worker/start/placement/worker-folder-placement'
import type { BotSessionWiringDeps } from './bot-session-wiring-deps'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'
import {
  readWorkerFolderRecord,
  reserveWorkerFolder,
  workerFolderPath
} from './bot-worker-folder-record'
import {
  closeTestDataFolder,
  createWorkerFolderFixture,
  openTestDataFolder,
  SOUL,
  type WorkerFolderFixture
} from './bot-worker-folder.test-fixture'

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))

let fixture: WorkerFolderFixture

beforeEach(async () => {
  openTestDataFolder()
  fixture = await createWorkerFolderFixture()
})

afterEach(async () => {
  fixture.db.close()
  await closeTestDataFolder()
})

describe('a worker started from a bot home without a project', () => {
  it.each([{}, { worktree: 'new-child' }, { worktree: 'new-top-level' }])(
    'gets an empty folder outside that home, listed under it: %o',
    async (params) => {
      const { store, bot, home } = fixture
      const { dispatchId, receipt } = await fixture.start(params)
      const folder = fixture.folderOf(dispatchId)
      const key = folderWorkspaceKey(folder.id)

      expect(receipt).toMatchObject({ state: 'ready' })
      expect(folder.folderPath.startsWith(join(testState.dir, 'worker-folders'))).toBe(true)
      expect(folder.folderPath.startsWith(home)).toBe(false)
      expect(readdirSync(folder.folderPath)).toEqual([])
      expect(fixture.runtime.createTerminal).toHaveBeenCalledWith(`id:${key}`, expect.anything())
      expect(store.getWorkspaceLineage(key)).toMatchObject({
        parentWorkspaceKey: folderWorkspaceKey(bot.folderWorkspaceId),
        origin: 'orchestration'
      })
      expect(fixture.db.getWorkerDispatch(dispatchId)?.worktree_id).toBe(key)
    }
  )

  it("never carries the bot's SOUL.md, MEMORY.md or rules into the worker's chat", async () => {
    const { bot, home } = fixture
    const { dispatchId } = await fixture.start()
    const folder = fixture.folderOf(dispatchId)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: launch instructions read only these dependencies.
    const wiring = botStructuredSessionWiring({
      store: () => ({ getBots: () => [bot], getRepos: () => [] }),
      bots: { memory: { version: () => 0, opened: () => {} } }
    } as unknown as BotSessionWiringDeps)
    const launch = (workspaceId: string, directory: string) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: launch instructions read only these fields of the record.
      const record = {
        sessionId: 'worker-chat',
        provider: 'codex',
        options: {},
        location: { workspaceId },
        providerHandleChain: []
      } as unknown as Parameters<typeof wiring.resolveSessionInstructions>[0]
      return wiring.resolveSessionInstructions(record, directory, null, false)
    }
    // The same call for the bot's own chat does carry them.
    const own = await launch(folderWorkspaceKey(bot.folderWorkspaceId), home)
    expect(own).toContain(SOUL)
    const worker = (await launch(folderWorkspaceKey(folder.id), folder.folderPath)) ?? ''
    for (const text of [SOUL, 'Unique memory marker', 'You are Scout', '## Rules', 'NO_REPLY']) {
      expect(worker).not.toContain(text)
    }
  })

  it('leaves placement alone once a project, terminal or other workspace is named', () => {
    const { runtime, bot } = fixture
    const caller = folderWorkspaceKey(bot.folderWorkspaceId)
    const target = (
      requestedWorktree: string,
      params: Parameters<typeof workerFolderTarget>[1]['params'] = {},
      callerWorktreeId: string = caller
    ) => workerFolderTarget(runtime, { params, requestedWorktree, callerWorktreeId })
    expect(target('current')).toEqual({ home: caller })
    expect(target(`id:${caller}`)).toEqual({ home: caller })
    expect(target('new-child', { repo: 'id:repo-1' })).toBeUndefined()
    expect(target('current', { terminal: 'term_worker' })).toBeUndefined()
    expect(target('id:repo-1::/work/app')).toBeUndefined()
    expect(target('current', {}, 'folder:somewhere-else')).toBeUndefined()
    // A teammate's own workspace in a shared bot's home is theirs.
    const teammates = personWorkspaceKey({
      folderWorkspaceId: bot.folderWorkspaceId,
      botId: bot.id,
      accountId: 'acct_mate'
    })
    expect(target('current', {}, teammates)).toBeUndefined()
  })
})

describe("a worker folder's own record", () => {
  it('says beside the folder which profile, Dispatch, workspace and directory it is', async () => {
    const { root } = fixture
    const { dispatchId } = await fixture.start()
    expect(root).toMatchObject({
      profileId: 'local-default',
      path: join(testState.dir, 'worker-folders', 'local-default')
    })
    expect(readdirSync(root.path).toSorted()).toEqual([dispatchId, `${dispatchId}.json`])
    expect(await readWorkerFolderRecord(root, dispatchId)).toMatchObject({
      profileId: 'local-default',
      dispatchId,
      workspaceId: fixture.folderOf(dispatchId).id,
      directory: { device: expect.any(String), inode: expect.any(String) }
    })
    // One copied from another profile or Dispatch proves nothing here.
    expect(
      await readWorkerFolderRecord({ ...root, profileId: 'local-other' }, dispatchId)
    ).toBeNull()
  })

  it('is never made over a folder that is already there', async () => {
    const { root } = fixture
    mkdirSync(join(root.path, 'ctx_taken'), { recursive: true })
    writeFileSync(join(root.path, 'ctx_taken', 'notes.md'), 'mine')
    await expect(reserveWorkerFolder(root, 'ctx_taken')).rejects.toThrow('worker_folder_exists')
    expect(readdirSync(root.path)).toEqual(['ctx_taken'])

    const first = await reserveWorkerFolder(root, 'ctx_once')
    await expect(reserveWorkerFolder(root, 'ctx_once')).rejects.toThrow('worker_folder_exists')
    // The first keeps its record, without which nobody could clean it up.
    expect(await readWorkerFolderRecord(root, 'ctx_once')).toEqual(first)
  })

  it.each(['..', '.', '', 'a/b', '../../bots/scout', 'a\\b', '.hidden', 'ctx.json'])(
    'refuses the name %j',
    async (name) => {
      await expect(reserveWorkerFolder(fixture.root, name)).rejects.toThrow(
        'worker_folder_name_invalid'
      )
    }
  )

  it.each(['worker-folders', join('worker-folders', 'local-default')])(
    'is not made through a link at %s',
    async (link) => {
      const elsewhere = join(testState.dir, 'elsewhere')
      mkdirSync(join(elsewhere, 'local-default'), { recursive: true })
      if (link !== 'worker-folders') {
        mkdirSync(join(testState.dir, 'worker-folders'))
      }
      symlinkSync(elsewhere, join(testState.dir, link))
      await expect(reserveWorkerFolder(fixture.root, 'ctx_linked')).rejects.toThrow(
        'worker_folder_root_redirected'
      )
      expect(readdirSync(join(elsewhere, 'local-default'))).toEqual([])
    }
  )

  it('leaves nothing behind when the workspace could not be made', async () => {
    const { runtime, root, store } = fixture
    const before = store.getFolderWorkspaces().length
    vi.spyOn(store, 'setWorkspaceLineage').mockImplementation(() => {
      throw new Error('no lineage')
    })
    await fixture.start().catch(() => undefined)
    expect(runtime.deleteFolderWorkspace).toHaveBeenCalledOnce()
    expect(readdirSync(root.path)).toEqual([])
    expect(store.getFolderWorkspaces()).toHaveLength(before)
    expect(workerFolderPath(root, 'ctx_a')).toBe(join(root.path, 'ctx_a'))
  })
})
