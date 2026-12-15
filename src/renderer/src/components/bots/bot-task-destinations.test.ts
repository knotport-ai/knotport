// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import * as activation from '@/lib/workspace/activation/sidebar-worktree-activation'
import * as workerOpen from '@/lib/open-orchestration-worker'
import * as automation from './bot-automation-open'
import { BOT, HEADLESS_WORKER } from './bot-task-destinations.test-fixture'
import { taskDestinations } from './bot-task-destinations'
const line = makeWorktree({ id: 'repo::topic', repoId: 'repo', hostId: 'local' })
const state = { repos: [], deleteStateByWorktreeId: {} }
afterEach(() => {
  vi.restoreAllMocks()
})
it('deduplicates workspace copies per host, preserves row order and opens once', () => {
  const onOpen = vi.fn()
  const activate = vi.spyOn(activation, 'activateWorktreeFromSidebar').mockResolvedValue(undefined)
  const targets = taskDestinations(
    BOT,
    [line, line, { ...line, hostId: 'runtime:other' }],
    [HEADLESS_WORKER, HEADLESS_WORKER],
    onOpen,
    state
  )
  expect(targets.map((target) => target.kind)).toEqual(['worktree', 'worktree', 'worker'])
  expect(activate).not.toHaveBeenCalled()
  targets[1]!.open()
  expect(activate).toHaveBeenCalledExactlyOnceWith(line.id, 'runtime:other')
  expect(onOpen).toHaveBeenCalledOnce()
})
it('omits a deleting workspace, a missing target and a never-started session', () => {
  const unavailable = { ...HEADLESS_WORKER, dispatchId: undefined }
  expect(
    taskDestinations(
      BOT,
      [line],
      [unavailable, { ...HEADLESS_WORKER, neverStarted: true }],
      vi.fn(),
      {
        repos: [],
        deleteStateByWorktreeId: {
          [line.id]: {
            isDeleting: true,
            error: null,
            canForceDelete: false,
            forceDeleteReason: null
          }
        }
      }
    )
  ).toEqual([])
})
it('uses the automation before a dispatch and preserves pane fallback for a missing session', () => {
  const onOpen = vi.fn()
  const run = { automationId: 'daily', runId: 'run1' }
  const automated = { ...HEADLESS_WORKER, run }
  const open = vi.spyOn(automation, 'openBotAutomation').mockImplementation(() => {})
  const reveal = vi.spyOn(workerOpen, 'revealWorkerPane').mockImplementation(() => {})
  const targets = taskDestinations(
    BOT,
    [],
    [automated, automated, { ...HEADLESS_WORKER, neverStarted: true, worktreeId: line.id }],
    onOpen,
    state
  )
  expect(targets.map((target) => target.kind)).toEqual(['automation', 'worktree'])
  for (const target of targets) {
    target.open()
  }
  expect(open).toHaveBeenCalledExactlyOnceWith(BOT.hostId, 'daily', 'run1')
  expect(reveal).toHaveBeenCalledExactlyOnceWith(line.id, null, undefined)
  expect(onOpen).toHaveBeenCalledTimes(2)
})
