import { hasOrdinaryWorkerReservation } from '../../../../../../../security/ordinary-owner-execution'
import { splitWorktreeIdForFilesystem } from '../../../../../../../../shared/worktree/id'
import { githubWorkerAuthority } from '../../../../../../orchestration/workers/launch/worker-github-authority'
import type { WorkerRetryCheckout } from '../../../../../../workspaces/startup/worker-retry-checkout-instance'
import { sandboxBotHome } from '../../../../../../../bots/bot-home'
import { isSessionTainted } from '../../../../../../../security/taint-policy'
import type { RuntimeTerminalCreate } from '../../../../../../../../shared/terminal/runtime/runtime-terminal-create-contract'
import type { AgentLaunchPreferences } from '../../../../../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { TuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent'
import {
  isGroupTriggeredDispatch,
  runStarter,
  workerTabPerson
} from '../../../../../../../bots/team-share/chat-tab-person'
import type { AgentLaunchSurfaceFactory } from '../../../../../../../agent-launch/agent-launch-surface-factories'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import type { CoordinatorChatPermission } from '../worker-chat-permission'
import {
  createExistingWorktreeWorkerTerminal,
  createStructuredWorkerSessionForWorktree,
  type WorkerEffect
} from './worker-placement-topology'

export type WorkerStructuredSession = Awaited<
  ReturnType<typeof createStructuredWorkerSessionForWorktree>
>

type WorkerSurfaceFactoryArgs = {
  runtime: KnotportRuntimeService
  db: OrchestrationDb
  dispatchId: string
  taskId: string
  parentPermission?: CoordinatorChatPermission
  launch: { preferences?: AgentLaunchPreferences }
  effects: WorkerEffect[]
  checkout?: WorkerRetryCheckout
  assertCheckout?: () => void
}

/** Create worker-specific background chat/redrive/mailbox or worker-task terminal without moving the sidebar. */
export function workerSurfaceFactory(
  args: WorkerSurfaceFactoryArgs,
  agent: TuiAgent,
  onTerminalCreation: (terminal: RuntimeTerminalCreate) => void,
  onStructuredSession: (session: WorkerStructuredSession) => void,
  startupPrompt: string | undefined,
  onStartupPromptCarry: ((carried: boolean) => void) | undefined
): AgentLaunchSurfaceFactory {
  const recordSurfaceStage = (worktreeId: string): void => {
    args.db.recordWorkerStage({
      dispatchId: args.dispatchId,
      stage: 'terminal_creating',
      worktreeId,
      effects: args.effects
    })
  }
  return {
    createStructuredSession: async ({ worktreeId }) => {
      args.assertCheckout?.()
      recordSurfaceStage(worktreeId)
      const dispatch = args.db.getDispatchContextById(args.dispatchId)
      const session = await createStructuredWorkerSessionForWorktree({
        runtime: args.runtime,
        worktreeId,
        agent,
        dispatchId: args.dispatchId,
        parentPermission: args.parentPermission,
        ...(args.launch.preferences ? { launchPreferences: args.launch.preferences } : {}),
        effects: args.effects,
        assertCheckout: args.assertCheckout,
        person: workerTabPerson(args.runtime.bots.list(), dispatch, worktreeId)
      })
      onStructuredSession(session)
      return {
        sessionId: session.identity.sessionId,
        handle: session.identity.handle,
        fence: session.fence
      }
    },
    createTerminalAgent: async ({ worktreeId }) => {
      recordSurfaceStage(worktreeId)
      const dispatch = args.db.getDispatchContextById(args.dispatchId)
      const ownerWorker =
        runStarter(dispatch) === 'owner' &&
        !(
          dispatch?.creator_knotport_session_id &&
          isSessionTainted(dispatch.creator_knotport_session_id)
        )
      const botHomes = (
        await Promise.all(
          args.runtime.bots
            .list()
            .filter((bot) => !bot.hostId || bot.hostId === 'local')
            .map((bot) => sandboxBotHome(bot))
        )
      ).filter((home): home is string => home !== null)
      args.assertCheckout?.()
      const terminal = await createExistingWorktreeWorkerTerminal({
        sandbox: {
          sessionId: args.dispatchId,
          ...(hasOrdinaryWorkerReservation(args.dispatchId)
            ? { ordinaryWorkerRequested: true }
            : {}),
          principalKind: 'worker',
          githubWorkerDispatch: true,
          githubWorkerAuthority: githubWorkerAuthority(
            args.runtime,
            args.db,
            dispatch,
            splitWorktreeIdForFilesystem(worktreeId)?.repoId
          ),
          actsFor: ownerWorker ? 'owner' : 'non_owner',
          blockOwnerHostWrites: ownerWorker && isGroupTriggeredDispatch(args.db, dispatch),
          botHomeDir: null,
          botHomes
        },
        runtime: args.runtime,
        worktreeId,
        workerRetryCheckout: args.checkout,
        agent,
        parentPermission: args.parentPermission,
        ...(args.launch.preferences ? { launchPreferences: args.launch.preferences } : {}),
        ...(startupPrompt ? { startupPrompt } : {}),
        ...(onStartupPromptCarry ? { onStartupPromptCarry } : {}),
        taskId: args.taskId,
        effects: args.effects,
        person: workerTabPerson(args.runtime.bots.list(), dispatch, worktreeId)
      })
      onTerminalCreation(terminal)
      return {
        handle: terminal.handle,
        terminalCreation: terminal,
        ...(terminal.warning ? { warning: terminal.warning } : {})
      }
    }
  }
}
