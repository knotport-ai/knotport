import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'knotport-retired-jira-'))
})

afterEach(async () => {
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

const WORKSPACE_ID = 'repo-1::/work/app'
const JIRA_URL = 'https://example.atlassian.net/browse/ENG-12'
const JIRA_NOTE = `Jira issue: [ENG-12 Fix login](${JIRA_URL})`
const githubIssue = {
  provider: 'github',
  type: 'issue',
  number: 4,
  title: 'Crash on start',
  url: 'https://github.com/o/r/issues/4'
}
const jiraIssue = {
  provider: 'jira',
  type: 'issue',
  number: 0,
  title: 'Fix login',
  url: JIRA_URL,
  jiraIdentifier: 'ENG-12'
}

// A profile the last Jira build saved: settings, filters, a repo default and a Jira-linked workspace.
const lastJiraBuildProfile = {
  schemaVersion: 1,
  repos: [
    {
      id: 'repo-1',
      path: '/work/app',
      displayName: 'app',
      badgeColor: '#737373',
      addedAt: 1,
      defaultJiraProject: { siteId: 'site-1', projectKey: 'ENG' }
    }
  ],
  worktreeMeta: {
    [WORKSPACE_ID]: {
      displayName: 'Fix login',
      comment: 'Ask design first.',
      linkedItems: [githubIssue, jiraIssue],
      linkedWorkItem: jiraIssue,
      linkedTaskSourceContext: { kind: 'task-source', provider: 'jira', projectId: 'ENG' }
    }
  },
  settings: {
    visibleTaskProviders: ['github', 'jira', 'linear'],
    defaultTaskSource: 'jira',
    jiraIssueKeyCasing: 'preserve',
    visibleTaskProvidersDefaultedForJira: true
  },
  ui: {
    jiraQuickFilterState: { selected: ['mine'] },
    jiraSavedFilterState: { filters: [{ id: 'f1', name: 'Mine', jql: 'assignee = me' }] },
    _jiraIssueWorktreeCardPropertyDefaulted: true,
    worktreeCardProperties: ['status', 'jira-issue', 'issue'],
    taskResumeState: { jiraPreset: 'assigned', jiraQuery: 'login', linearQuery: 'kept' }
  },
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {}
}

it('removes Jira data from a saved profile and keeps a Jira-linked workspace with its link in the notes', async () => {
  writeDataFile(lastJiraBuildProfile)
  const store = createStore()

  const settings = store.getSettings()
  expect(settings).not.toHaveProperty('jiraIssueKeyCasing')
  expect(settings).not.toHaveProperty('visibleTaskProvidersDefaultedForJira')
  expect(settings.visibleTaskProviders).toEqual(['github', 'linear'])
  expect(settings.defaultTaskSource).toBe('github')
  const ui = store.getUI()
  expect(ui).not.toHaveProperty('jiraQuickFilterState')
  expect(ui).not.toHaveProperty('jiraSavedFilterState')
  expect(ui).not.toHaveProperty('_jiraIssueWorktreeCardPropertyDefaulted')
  expect(ui.worktreeCardProperties).not.toContain('jira-issue')
  expect(ui.taskResumeState).toEqual({ linearQuery: 'kept' })
  expect(store.getRepos()[0]).not.toHaveProperty('defaultJiraProject')

  const workspace = store.getAllWorktreeMeta()[WORKSPACE_ID]
  expect(workspace?.displayName).toBe('Fix login')
  expect(workspace?.comment).toBe(`Ask design first.\n\n${JIRA_NOTE}`)
  expect(workspace?.linkedItems?.map((item) => item.provider)).toEqual(['github'])
  expect(workspace?.linkedWorkItem ?? null).toBeNull()
  expect(workspace?.linkedTaskSourceContext ?? null).toBeNull()

  await store.flushAsync()
  await closeTestStores()
  const saved = readPersistedState()
  expect(JSON.stringify({ ...saved, worktreeMeta: {} })).not.toMatch(/jira/i)

  // A second load finds nothing left to move and does not repeat the note.
  expect(createStore().getAllWorktreeMeta()[WORKSPACE_ID]?.comment).toBe(
    `Ask design first.\n\n${JIRA_NOTE}`
  )
})
