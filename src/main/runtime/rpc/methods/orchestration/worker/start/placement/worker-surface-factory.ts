import { splitWorktreeIdForFilesystem } from '../../../../../../../../shared/worktree/id'
import { githubWorkerAuthority } from '../../../../../../orchestration/workers/launch/worker-github-authority'
import type { WorkerRetryCheckout } from '../../../../../../workspaces/startup/worker-retry-checkout-instance'
import { sandboxBotHome } from '../../../../../../../bots/bot-home'
import {
  planWorkerLaunch,
  type WorkerLaunchBinding
} from '../../../../../../orchestration/workers/launch/worker-launch-plan'
import type { RuntimeTerminalCreate } from '../../../../../../../../shared/terminal/runtime/runtime-terminal-create-contract'
import type { AgentLaunchPreferences } from '../../../../../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { TuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent'
import { workerTabPerson } from '../../../../../../../bots/team-share/chat-tab-person'
import type { AgentLaunchSurfaceFactory } from '../../../../../../../agent-launch/agent-launch-surface-factories'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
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
  launch: { preferences?: AgentLaunchPreferences }
  effects: WorkerEffect[]
  checkout?: WorkerRetryCheckout
  assertCheckout?: () => void
}

/** Create worker-specific background chat/redrive/mailbox or worker-task terminal without moving the sidebar. */
export function workerSurfaceFactory(
  args: WorkerSurfaceFactoryArgs,
  agent: TuiAgent,
  onTerminalCreation: (terminal: RuntimeTerminalCreate, binding: WorkerLaunchBinding) => void,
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
        launchPreferences: args.launch.preferences,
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
      const botHomes = (
        await Promise.all(
          args.runtime.bots
            .list()
            .filter((bot) => !bot.hostId || bot.hostId === 'local')
            .map((bot) => sandboxBotHome(bot))
        )
      ).filter((home): home is string => home !== null)
      args.assertCheckout?.()
      const { dispatch, sandbox, preferences, binding } = planWorkerLaunch(args, agent, false)
      const terminal = await createExistingWorktreeWorkerTerminal({
        sandbox: {
          ...sandbox,
          githubWorkerAuthority: githubWorkerAuthority(
            args.runtime,
            args.db,
            dispatch,
            splitWorktreeIdForFilesystem(worktreeId)?.repoId
          ),
          botHomeDir: null,
          botHomes
        },
        runtime: args.runtime,
        worktreeId,
        workerRetryCheckout: args.checkout,
        agent,
        launchPreferences: preferences,
        ...(startupPrompt ? { startupPrompt } : {}),
        ...(onStartupPromptCarry ? { onStartupPromptCarry } : {}),
        taskId: args.taskId,
        effects: args.effects,
        person: workerTabPerson(args.runtime.bots.list(), dispatch, worktreeId)
      })
      onTerminalCreation(terminal, binding)
      return {
        handle: terminal.handle,
        terminalCreation: terminal,
        ...(terminal.warning ? { warning: terminal.warning } : {})
      }
    }
  }
}
