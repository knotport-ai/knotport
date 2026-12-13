import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeTestStores,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from './persistence-test-harness'
import { NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE } from '../../shared/feature-education/chat-ui-launch-tip-audience'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

// Every profile Knotport has saved carries this record, so the retired Chat UI carry never runs.
const savedProfile = (settings: Record<string, unknown>) => ({
  schemaVersion: 1,
  repos: [],
  worktreeMeta: {},
  settings,
  ui: {},
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {},
  chatUiLaunchTipAudience: NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE
})

async function surfaceAcrossRestart(): Promise<string[]> {
  const surfaces: string[] = []
  for (let run = 0; run < 2; run++) {
    const store = createStore()
    surfaces.push(store.getSettings().agentDefaultSurface ?? 'absent')
    await store.flushAsync()
    await closeTestStores()
  }
  return surfaces
}

describe('chat as the default for new agent tabs', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'knotport-chat-default-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('starts a new profile on chat', async () => {
    expect(await surfaceAcrossRestart()).toEqual(['chat', 'chat'])
  })

  it('moves a saved terminal that was only the old default to chat once', async () => {
    writeDataFile(savedProfile({ agentDefaultSurface: 'terminal' }))
    expect(await surfaceAcrossRestart()).toEqual(['chat', 'chat'])
    expect(readPersistedState().settings.agentDefaultSurfaceDefaultedToChat).toBe(true)
  })

  it.each([
    ['a paired client saved it', { agentDefaultSurfaceChosen: true }],
    ['per-agent choices were made', { nativeChatProviders: { claude: true } }]
  ])('keeps a saved terminal when %s', async (_, evidence) => {
    writeDataFile(savedProfile({ agentDefaultSurface: 'terminal', ...evidence }))
    expect(await surfaceAcrossRestart()).toEqual(['terminal', 'terminal'])
  })

  it('keeps a terminal chosen after the move', async () => {
    writeDataFile(savedProfile({ agentDefaultSurface: 'terminal' }))
    const store = createStore()
    expect(store.getSettings().agentDefaultSurface).toBe('chat')
    store.updateSettings({ agentDefaultSurface: 'terminal' })
    await store.flushAsync()
    await closeTestStores()
    expect(await surfaceAcrossRestart()).toEqual(['terminal', 'terminal'])
  })
})
