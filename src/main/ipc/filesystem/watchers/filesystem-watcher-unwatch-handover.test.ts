// A renderer handing a folder's coverage to another watch must still get every event this watch saw but hadn't sent it.
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { handleMock, subscribeMock, statMock } = vi.hoisted(() => ({
  handleMock: vi.fn(),
  subscribeMock: vi.fn(),
  statMock: vi.fn()
}))

vi.mock('electron', () => ({ ipcMain: { handle: handleMock } }))
vi.mock('node:fs/promises', () => ({ stat: vi.fn(async () => ({ isDirectory: () => true })) }))
vi.mock('../../../filesystem/asar-transparent-fs', () => ({ statWithoutArchiveLock: statMock }))
vi.mock('../watcher-process/parcel-watcher-process', () => ({
  subscribeViaWatcherProcess: subscribeMock,
  disposeWatcherProcess: vi.fn(),
  setSharedWatcherDeliveryStallListener: vi.fn()
}))

import {
  WATCHER_TEARDOWN_GRACE_MS,
  watcherLifecycleState
} from './filesystem-watcher-lifecycle-state'
import { closeLocalWatcherForWorktreePath } from './filesystem-watcher-local-removal'
import { closeAllWatchers } from './filesystem-watcher-shutdown'
import { registerFilesystemWatcherHandlers } from './filesystem-watcher-handlers'

type WatchCallback = (err: Error | null, events: unknown[]) => void
type Handler = (event: unknown, args: unknown) => unknown

const worktree = process.platform === 'win32' ? 'C:\\repo\\linked\\a\\b' : '/repo/linked/a/b'

const handlers = new Map<string, Handler>()
let emit: WatchCallback

beforeEach(async () => {
  vi.useFakeTimers()
  handleMock.mockReset()
  handleMock.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler)
  })
  subscribeMock.mockReset()
  subscribeMock.mockImplementation(async (_dir: string, callback: WatchCallback) => {
    emit = callback
    return { unsubscribe: vi.fn().mockResolvedValue(undefined) }
  })
  statMock.mockReset()
  registerFilesystemWatcherHandlers()
  await closeAllWatchers()
})

afterEach(async () => {
  await closeAllWatchers()
  vi.useRealTimers()
})

function sender() {
  return { id: 1, isDestroyed: () => false, send: vi.fn(), on: vi.fn(), removeListener: vi.fn() }
}

it('honors release during the first lazy subscription import', async () => {
  const event = { sender: sender() }
  const args = { worktreePath: worktree }
  const installing = handlers.get('fs:watchWorktree')!(event, args)
  const leaving = handlers.get('fs:unwatchWorktree')!(event, args)
  await Promise.all([installing, leaving])
  await vi.advanceTimersByTimeAsync(WATCHER_TEARDOWN_GRACE_MS)
  expect(watcherLifecycleState.watchedRoots.size).toBe(0)
})

it('hands back an edit that was queued or still flushing when the window unwatched', async () => {
  const edit = { type: 'update', path: join(worktree, 'two.md') }
  const handedBack = {
    worktreePath: worktree,
    events: [{ kind: 'update', absolutePath: edit.path }]
  }

  // Queued: the 100 ms flush window hasn't closed yet.
  const queued = sender()
  await handlers.get('fs:watchWorktree')!({ sender: queued }, { worktreePath: worktree })
  emit(null, [edit])
  const fromQueue = handlers.get('fs:unwatchWorktree')!(
    { sender: queued },
    { worktreePath: worktree, handOver: true }
  )
  await vi.advanceTimersByTimeAsync(1_000)
  expect(queued.send).not.toHaveBeenCalledWith('fs:changed', expect.anything())
  expect(fromQueue).toEqual(handedBack)

  await closeAllWatchers()

  // Flushing: the batch left the queue and is waiting on its directory stat.
  statMock.mockReturnValue(new Promise(() => {}))
  const flushing = sender()
  await handlers.get('fs:watchWorktree')!({ sender: flushing }, { worktreePath: worktree })
  emit(null, [edit])
  await vi.advanceTimersByTimeAsync(1_000)
  expect(statMock).toHaveBeenCalled()
  const fromFlush = handlers.get('fs:unwatchWorktree')!(
    { sender: flushing },
    { worktreePath: worktree, handOver: true }
  )
  expect(flushing.send).not.toHaveBeenCalledWith('fs:changed', expect.anything())
  expect(fromFlush).toEqual(handedBack)

  await closeAllWatchers()

  // Cancelled out: a file created and deleted inside the window leaves nothing to hand back.
  const cancelled = sender()
  await handlers.get('fs:watchWorktree')!({ sender: cancelled }, { worktreePath: worktree })
  emit(null, [
    { type: 'create', path: edit.path },
    { type: 'delete', path: edit.path }
  ])
  expect(
    handlers.get('fs:unwatchWorktree')!(
      { sender: cancelled },
      { worktreePath: worktree, handOver: true }
    )
  ).toBeUndefined()
})

it('keeps shared coverage until the last release, resumes during grace and drains on removal', async () => {
  const first = { sender: sender() }
  const second = { sender: { ...sender(), id: 2 } }
  const args = { worktreePath: worktree }
  const watch = handlers.get('fs:watchWorktree')!
  const unwatch = handlers.get('fs:unwatchWorktree')!
  const closed: string[] = []
  subscribeMock.mockImplementation(async (dir: string) => ({
    unsubscribe: async () => {
      closed.push(dir)
    }
  }))
  await watch(first, args)
  await watch(second, args)
  await unwatch(first, args)
  await vi.advanceTimersByTimeAsync(WATCHER_TEARDOWN_GRACE_MS)
  expect(closed).toEqual([])
  await unwatch(second, args)
  await vi.advanceTimersByTimeAsync(WATCHER_TEARDOWN_GRACE_MS - 1)
  await watch(first, args)
  await vi.advanceTimersByTimeAsync(WATCHER_TEARDOWN_GRACE_MS)
  expect(closed).toEqual([])
  await unwatch(first, args)
  await unwatch(first, args)
  await vi.advanceTimersByTimeAsync(WATCHER_TEARDOWN_GRACE_MS)
  expect(closed).toEqual([worktree])
  expect(await watch(first, args)).toBe('watching')
  await unwatch(first, args)
  await closeLocalWatcherForWorktreePath(worktree)
  await vi.advanceTimersByTimeAsync(WATCHER_TEARDOWN_GRACE_MS)
  expect(closed).toEqual([worktree, worktree])
  expect(watcherLifecycleState.watchedRoots.size).toBe(0)
  expect(watcherLifecycleState.pendingTeardowns.size).toBe(0)
  expect(watcherLifecycleState.pendingLocalUnsubscribes.size).toBe(0)
})
