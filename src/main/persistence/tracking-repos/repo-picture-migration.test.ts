import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState,
  writeDataFile
} from '../persistence-test-harness'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

const savedProfile = {
  schemaVersion: 1,
  repos: [
    makeRepo({ id: 'old', path: '/code/old', displayName: 'old' }),
    makeRepo({
      id: 'chosen',
      path: '/code/chosen',
      displayName: 'chosen',
      picture: { seed: 'kept-seed', icon: 'lightbulb' }
    })
  ],
  worktreeMeta: {},
  settings: {},
  ui: {},
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {}
}

async function picturesAfterLoad(): Promise<Record<string, unknown>> {
  const store = createStore()
  const pictures = Object.fromEntries(store.getRepos().map((repo) => [repo.id, repo.picture]))
  await store.flushAsync()
  await closeTestStores()
  return pictures
}

describe('project pictures in saved profiles', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'knotport-repo-pictures-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('gives a project saved without one a seed once, which survives a restart and a rename', async () => {
    writeDataFile(savedProfile)
    const first = await picturesAfterLoad()
    expect(first.chosen).toEqual({ seed: 'kept-seed', icon: 'lightbulb' })
    expect(first.old).toEqual({ seed: expect.stringMatching(/^[0-9a-f-]{36}$/) })

    expect(await picturesAfterLoad()).toEqual(first)

    const store = createStore()
    store.updateRepo({ id: 'old' }, { displayName: 'renamed' })
    await store.flushAsync()
    await closeTestStores()
    expect(await picturesAfterLoad()).toEqual(first)
  })

  it('gives a project its seed when it is added, the one it keeps', async () => {
    const store = createStore()
    store.addRepo(makeRepo({ id: 'new', path: '/code/new' }))
    const added = store.getRepos().find((repo) => repo.id === 'new')?.picture
    await store.flushAsync()
    await closeTestStores()
    expect(added).toEqual({ seed: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect((await picturesAfterLoad()).new).toEqual(added)
  })
})
