import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../src/shared/worktree/host-qualified-identity'
import { asHostWorktree } from '../worktree/catalog/host-worktree-from-row'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { hostBotWorkerLines } from './host-bot-worker-lines'

const NOW = 1_700_000_000_000
beforeEach(() => {
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

const row = (worktreeId: string, extra: Partial<Worktree> = {}): Worktree => ({
  worktreeId,
  isActive: false,
  path: `/work/${worktreeId}`,
  repoId: 'repo',
  repo: 'repo',
  branch: worktreeId,
  displayName: worktreeId,
  liveTerminalCount: 0,
  hasAttachedPty: false,
  unread: false,
  isPinned: false,
  linkedPR: null,
  ...extra
})

it('says which line each workspace of a branch sits under, whatever order they are drawn in', () => {
  const identity = (id: string) => composeWorktreeHostIdentity(LOCAL_EXECUTION_HOST_ID, id)
  const rows = [
    row('home'),
    row('worker'),
    row('child'),
    // Waiting on you, so it is drawn before its parent.
    row('grandchild', { status: 'permission' }),
    row('below-unlisted')
  ]
  const tree: Record<string, string[]> = {
    home: ['worker'],
    worker: ['child', 'unlisted'],
    child: ['grandchild'],
    unlisted: ['below-unlisted']
  }
  const { branches } = hostBotWorkerLines({
    listing: { view: DEFAULT_BOT_SIDEBAR_VIEW },
    homeRow: rows[0]!,
    lineage: {
      childrenByParentIdentity: new Map(
        Object.entries(tree).map(([parent, children]) => [
          identity(parent),
          children.map((id) => asHostWorktree(row(id), LOCAL_EXECUTION_HOST_ID))
        ])
      ),
      rowByIdentity: new Map(rows.map((each) => [identity(each.worktreeId), each])),
      hostOf: () => LOCAL_EXECUTION_HOST_ID
    },
    drawRow: (drawn) => ({ row: drawn, view: {} }),
    paused: false
  })
  const { lines, parents } = branches[0]!
  const names = lines.map((line) => line.row.worktreeId)
  expect(names.slice(0, 2)).toEqual(['worker', 'grandchild'])
  expect(Object.fromEntries(names.map((name, at) => [name, names[parents![at]!]]))).toEqual({
    worker: 'worker',
    child: 'worker',
    grandchild: 'child',
    // The phone has no row for its parent, so it moves up.
    'below-unlisted': 'worker'
  })
})

it('keeps a sleeping worker whose child has an agent at work while sleeping ones are hidden', () => {
  const identity = (id: string) => composeWorktreeHostIdentity(LOCAL_EXECUTION_HOST_ID, id)
  const list = (state: RuntimeWorktreeAgentRow['state'], silentFor = 0) => {
    const agent: RuntimeWorktreeAgentRow = {
      paneKey: 'pane',
      parentPaneKey: null,
      agentType: 'claude',
      state,
      prompt: '',
      taskTitle: null,
      displayName: null,
      lastAssistantMessage: null,
      toolName: null,
      toolInput: null,
      interrupted: false,
      stateStartedAt: NOW - silentFor,
      updatedAt: NOW - silentFor,
      hasLivePty: true
    }
    const asleep = { status: 'inactive' as const }
    const rows = [
      row('home'),
      row('parent', asleep),
      row('child', { status: 'permission', agents: [agent] }),
      row('other', asleep)
    ]
    const children = (...ids: string[]) =>
      ids.map((id) => asHostWorktree(row(id), LOCAL_EXECUTION_HOST_ID))
    return hostBotWorkerLines({
      listing: { view: { ...DEFAULT_BOT_SIDEBAR_VIEW, hideSleepingWorkers: true } },
      homeRow: rows[0]!,
      lineage: {
        childrenByParentIdentity: new Map([
          [identity('home'), children('parent', 'other')],
          [identity('parent'), children('child')]
        ]),
        rowByIdentity: new Map(rows.map((each) => [identity(each.worktreeId), each])),
        hostOf: () => LOCAL_EXECUTION_HOST_ID
      },
      drawRow: (drawn) => ({ row: drawn, view: {} }),
      paused: false
    }).branches.map(({ lines }) => lines.map((line) => line.row.worktreeId))
  }
  expect(list('waiting')).toEqual([['parent', 'child']])
  // A question stays silent until it is answered.
  expect(list('waiting', 60 * 60_000)).toEqual([['parent', 'child']])
  expect(list('done')).toEqual([])
})
