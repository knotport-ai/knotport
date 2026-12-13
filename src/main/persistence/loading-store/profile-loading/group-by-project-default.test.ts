import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeTestStores,
  createStore,
  testState,
  writeDataFile
} from '../../persistence-test-harness'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

const savedOnTheFlatList = {
  schemaVersion: 1,
  repos: [],
  worktreeMeta: {},
  settings: {},
  ui: { groupBy: 'none' },
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {}
}

async function groupByAfterLoad(choose?: 'none'): Promise<string> {
  const store = createStore()
  if (choose) {
    store.updateUI({ groupBy: choose })
  }
  const { groupBy } = store.getUI()
  await store.flushAsync()
  await closeTestStores()
  return groupBy
}

describe('workspaces grouped by project by default', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'knotport-group-by-project-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('moves a profile saved on the flat list to projects once, then keeps a later flat choice', async () => {
    writeDataFile(savedOnTheFlatList)
    expect(await groupByAfterLoad()).toBe('repo')
    expect(await groupByAfterLoad('none')).toBe('none')
    expect(await groupByAfterLoad()).toBe('none')
  })

  it('keeps a new profile’s flat choice across a restart', async () => {
    expect(await groupByAfterLoad()).toBe('repo')
    expect(await groupByAfterLoad('none')).toBe('none')
    expect(await groupByAfterLoad()).toBe('none')
  })
})
