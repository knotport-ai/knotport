import { ipcMain } from 'electron'
import { watcherLifecycleState } from './filesystem-watcher-lifecycle-state'
import type * as FilesystemWatcherLocalSubscription from './filesystem-watcher-local-subscription'
import type { WatchWorktreeResult } from '../../../../shared/file-watch/watch-worktree-result'
import type { FsChangedPayload } from '../../../../shared/file-watch/filesystem-change-event'

let loadingSubscriptions: Promise<typeof FilesystemWatcherLocalSubscription> | undefined
let localSubscriptionModule: typeof FilesystemWatcherLocalSubscription | null = null

export function registerFilesystemWatcherHandlers(): void {
  ipcMain.handle(
    'fs:watchWorktree',
    async (
      event,
      args: { worktreePath: string; connectionId?: string }
    ): Promise<WatchWorktreeResult | undefined> => {
      // Remote workspaces watch through runtime streams; local IPC has no SSH filesystem transport.
      if (args.connectionId) {
        return undefined
      }
      // Reopen for post-shutdown attachment; older callers retain the retired generation.
      watcherLifecycleState.localWatchersClosed = false
      const generation = watcherLifecycleState.localWatcherLifecycleGeneration
      if (!localSubscriptionModule) {
        loadingSubscriptions ??= import('./filesystem-watcher-local-subscription')
        try {
          localSubscriptionModule = await loadingSubscriptions
        } finally {
          loadingSubscriptions = undefined
        }
      }
      await localSubscriptionModule.subscribeLocalWatcher(
        args.worktreePath,
        event.sender,
        generation
      )
      // Why: an unwatchable or capacity-deferred root resolves the same way, so callers that hand off coverage need the outcome.
      return localSubscriptionModule.localWatchResultFor(args.worktreePath, event.sender.id)
    }
  )

  ipcMain.handle(
    'fs:unwatchWorktree',
    (
      event,
      args: { worktreePath: string; connectionId?: string; handOver?: boolean }
    ): FsChangedPayload | undefined | Promise<FsChangedPayload | undefined> => {
      if (args.connectionId) {
        return undefined
      }
      // A release during the first lazy import must follow its watch, even before setup starts.
      if (!localSubscriptionModule && loadingSubscriptions) {
        return loadingSubscriptions.then((subscriptions) =>
          subscriptions.unsubscribeLocalWatcher(args.worktreePath, event.sender.id, args.handOver)
        )
      }
      return localSubscriptionModule?.unsubscribeLocalWatcher(
        args.worktreePath,
        event.sender.id,
        args.handOver === true
      )
    }
  )
}
