// Opens a worker from the host list at its own session, not just the workspace it runs in, which others
// may share: its pane when the read names one, else where its Dispatch's host finds it.
import { useCallback, useEffect, useRef } from 'react'
import { usePathname } from 'expo-router'
import type { BotChatTreeWorker } from '../../../src/shared/bots/bot-chat-tree'
import { botWorkerMayRunOn } from '../../../src/shared/bots/bot-worker-line-match'
import type { HostScreenController } from '../host-screen/use-host-screen-controller'
import { rpcClientForExecutionHost } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { botWorkerExecutionHost, openBotItemWorker } from './items/bot-item-worker-open'

export function useOpenHostBotWorker({
  actions,
  client,
  hostCapabilities,
  state
}: Pick<HostScreenController, 'actions' | 'client' | 'hostCapabilities' | 'state'>): (
  /** The bot's computer, which keeps its Dispatches. */
  home: Pick<Worktree, 'hostId'>,
  worker: BotChatTreeWorker,
  title: string,
  /** The workspace whose line was pressed; it opens as it is when its worker's session can't. */
  workspace?: Worktree
) => void {
  const pathname = usePathname()
  // A later press, or leaving the page, drops a lookup still under way.
  const asked = useRef(0)
  useEffect(
    () => () => {
      asked.current += 1
    },
    [pathname]
  )
  const latest = useRef({ actions, client, hostCapabilities, state })
  useEffect(() => {
    latest.current = { actions, client, hostCapabilities, state }
  }, [actions, client, hostCapabilities, state])
  // One callback, so a poll that leaves a row alone doesn't draw it again.
  return useCallback((home, worker, title, workspace) => {
    const { actions, client, hostCapabilities, state } = latest.current
    asked.current += 1
    const ask = asked.current
    const { dispatchId, ...withoutSession } = worker
    // Offline, a workspace still opens at once from what the phone has kept.
    const reachable = client && (!workspace || client.getState() === 'connected') ? client : null
    openBotItemWorker(worker.neverStarted || !dispatchId ? withoutSession : worker, {
      client: reachable && rpcClientForExecutionHost(reachable, hostCapabilities, home.hostId),
      botHostId: home.hostId,
      hostCapabilities,
      loaded: [],
      open: (found) => {
        const { worktreeId, paneKey } = found
        if (!worktreeId || asked.current !== ask) {
          return
        }
        // Another host can have a workspace of the same id.
        const inWorkspace =
          workspace?.worktreeId === worktreeId &&
          botWorkerMayRunOn(found, workspace.hostId, home.hostId)
        actions.openWorktreeSession(
          inWorkspace
            ? workspace
            : {
                worktreeId,
                hostId: botWorkerExecutionHost(found, home.hostId),
                displayName: title,
                repo: ''
              },
          paneKey
        )
      },
      current: () => asked.current === ask,
      showToast: workspace ? () => actions.openWorktreeSession(workspace) : state.setActionError
    })
  }, [])
}
