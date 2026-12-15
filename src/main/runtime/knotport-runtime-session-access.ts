import { isOrdinaryOwnerHome } from '../security/ordinary-owner-authority'
import {
  ordinaryOwnerLaunch,
  mayUseOrdinaryOwnerLaunch
} from '../security/ordinary-owner-execution'
import { projectGithubLaunchPolicy } from '../security/github-project-provider'
import { linkedWorktreeSandbox } from '../security/linked-worktree-sandbox'
import { githubWorkerAuthority } from './orchestration/workers/launch/worker-github-authority'
import { markGithubManagedWorker } from '../security/github-worker-grant'
import { queueGithubScopeBinding } from '../security/local-owner-queue-facts'
import {
  botOwnerGithubLaunch,
  recordBotOwnerGithubSend,
  reserveBotOwnerGithubTurn
} from '../security/github-bot-owner-turn'
import {
  githubBrokerScopeForBotHome,
  githubBrokerScopeForHome,
  githubBrokerScopeForRepo,
  workerRepositoryScope
} from '../security/github-broker-scope'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { isFloatingWorkspaceId } from '../../shared/workspace/identity/floating-workspace-worktree'
import { chatPersonOf, isGroupTriggeredDispatch } from '../bots/team-share/chat-tab-person'
import { sandboxBotHome } from '../bots/bot-home'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { resolveFolderWorkspaceHost } from '../../shared/folder-workspaces/folder-workspace-execution-host'
import { isSessionTainted } from '../security/taint-policy'
import { isKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address'
import { canonicalKnotportSessionId } from './orchestration/addressing/session-lineage/canonical-knotport-session-id'
import {
  isRecordedStructuredWorkerSession,
  readStructuredAgentSessionRecord,
  resolveStructuredWorkerIdentityForSession
} from './orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { AgentSandboxLaunchOptions } from '../security/universal-agent-sandbox'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import type { WiredBot } from '../bots/bot-structured-session-wiring'
import type { RuntimeStore } from './construction/runtime-store-contract'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { KnotportRuntimeWithBots } from './knotport-runtime-bots'
import type {
  AgentSessionExecutionLocation,
  AgentSessionRecord
} from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  isConfinedTurnPolicy,
  type ResolvedTurnToolPolicy
} from '../bots/shared-groups/non-owner-tool-policy'
function localFolderPath(
  store: RuntimeStore,
  location: AgentSessionExecutionLocation
): string | undefined {
  if (location.workspaceKind !== 'folder') {
    return undefined
  }
  const scope = parseWorkspaceKey(location.workspaceId)
  if (scope?.type !== 'folder') {
    return undefined
  }
  const id = scope.folderWorkspaceId
  const folder = store.getFolderWorkspace?.(id)
  const folderWorkspaces = store.getFolderWorkspaces?.()
  const projectGroups = store.getProjectGroups?.()
  if (
    !folder?.folderPath ||
    folder.isArchived ||
    folder.connectionId ||
    (folder.executionHostId != null && folder.executionHostId !== LOCAL_EXECUTION_HOST_ID) ||
    !folderWorkspaces ||
    !projectGroups
  ) {
    return undefined
  }
  const host = resolveFolderWorkspaceHost(
    { folderWorkspaces, projectGroups, repos: store.getRepos() },
    id
  )
  return host.kind === 'local' ? folder.folderPath : undefined
}

export abstract class KnotportRuntimeWithSessionAccess extends KnotportRuntimeWithBots {
  protected readonly wiredBotLookup = createBotLookupIndex(() => this.wiredBots())
  /** The bots on this host's store, read per call. */
  protected wiredBots(): readonly WiredBot[] {
    return this.store?.getBots?.() ?? []
  }

  abstract getSessionConfinementPolicy(sessionId: string): ResolvedTurnToolPolicy | null
  protected async resolveSessionSandbox(
    store: () => RuntimeStore,
    record: AgentSessionRecord
  ): Promise<AgentSandboxLaunchOptions> {
    const bot = this.wiredBotLookup.byHome(record.location.workspaceId)
    const policy = this.getSessionConfinementPolicy(record.sessionId)
    const db = this.getOrchestrationDb()
    const asks = db.getBotConversationActsFor(record.sessionId)?.actsFor
    const confined = isConfinedTurnPolicy(policy) || record.sessionId.includes('-confined-')
    const ownerRequest = policy?.isOwnerRequest ?? true
    const owner =
      ownerRequest &&
      !confined &&
      chatPersonOf(this, this.wiredBots(), record.sessionId).starter === 'owner' &&
      (asks === undefined || (asks.length > 0 && asks.every((asker) => asker.kind === 'owner')))
    const worker = resolveStructuredWorkerIdentityForSession(record.sessionId, db)
    const managedWorker =
      worker !== null ||
      (isKnotportSessionId(record.sessionId) &&
        isRecordedStructuredWorkerSession(canonicalKnotportSessionId(record.sessionId), db))
    const dispatch = worker && db.getLatestDispatchForTerminal(worker.handle, worker.paneKey)
    const homes = await Promise.all(
      this.wiredBots()
        .filter((other) => !other.hostId || other.hostId === LOCAL_EXECUTION_HOST_ID)
        .map(async (other) => ({
          id: other.id,
          dir: await sandboxBotHome(
            other,
            store().getFolderWorkspace?.(other.folderWorkspaceId)?.folderPath
          )
        }))
    )
    const grants: AgentSandboxLaunchOptions = {
      sessionId: record.sessionId,
      principalKind: bot ? 'bot' : 'worker',
      botId: bot?.id,
      botHomeDir: homes.find((entry) => entry.id === bot?.id)?.dir ?? null,
      botHomes: homes.map((entry) => entry.dir).filter((home): home is string => home !== null),
      actsFor: owner ? 'owner' : 'non_owner',
      // Existing saved selections and explicit Off keep their enforced broker path.
      ...(bot && bot.projectGitHubIssueRepo !== undefined ? { workspaceSandboxEnabled: true } : {}),
      blockOwnerHostWrites: Boolean(
        worker && (!dispatch || isGroupTriggeredDispatch(db, dispatch))
      ),
      tainted: isSessionTainted(record.sessionId)
    }
    const worktree = splitWorktreeIdForFilesystem(record.location.workspaceId)
    const repo = worktree && store().getRepoForHost?.(worktree.repoId, LOCAL_EXECUTION_HOST_ID)
    if (managedWorker) {
      markGithubManagedWorker(record.sessionId)
      grants.githubWorkerDispatch = true
      grants.githubWorkerAuthority = owner
        ? githubWorkerAuthority(
            // The source reads the local runtime store and rechecks repository enrollment.
            { requireStore: () => store() },
            db,
            dispatch || undefined,
            worktree?.repoId
          )
        : undefined
    }
    // An owner Send or worker brief must match the host's current identity and launch lease.
    const ordinary = ordinaryOwnerLaunch(record.sessionId, record.lease.reservedSpawnToken)
    const { location } = record
    if (
      owner &&
      ordinary &&
      !grants.tainted &&
      location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      location.wslDistro === null
    ) {
      const folderPath = localFolderPath(store(), location)
      const homeAllowsOrdinary = bot ? isOrdinaryOwnerHome(bot) && Boolean(folderPath) : true
      const workerOriginMatchesHome = () => {
        // A desktop-created worker has no chat creator. An agent-created worker's
        // reserved dispatch already binds its creator to the authenticated source chat.
        if (!bot || !dispatch?.creator_knotport_session_id) {
          return true
        }
        const origin = readStructuredAgentSessionRecord(dispatch.creator_knotport_session_id)
        return (
          origin?.location.workspaceId === location.workspaceId &&
          origin.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
          origin.location.wslDistro === null
        )
      }
      const verifiedWorker =
        worker?.hostScope.kind === 'local' &&
        worker.worktreeId === location.workspaceId &&
        dispatch &&
        ordinary.workerDispatchId === dispatch.id &&
        homeAllowsOrdinary &&
        Boolean((worktree && repo) || folderPath) &&
        workerOriginMatchesHome() &&
        !isGroupTriggeredDispatch(db, dispatch)
      const verifiedPersonal =
        !managedWorker &&
        !ordinary.workerDispatchId &&
        (bot
          ? homeAllowsOrdinary
          : Boolean(
              (worktree && repo) || folderPath || isFloatingWorkspaceId(location.workspaceId)
            ))
      if (verifiedWorker || verifiedPersonal) {
        const current = ordinary.current
        ordinary.current = () => {
          const active = this.getSessionConfinementPolicy(record.sessionId)
          const currentAsks = db.getBotConversationActsFor(record.sessionId)?.actsFor
          const currentBot = this.wiredBotLookup.byHome(record.location.workspaceId)
          return (
            current() &&
            !isConfinedTurnPolicy(active) &&
            (active as ResolvedTurnToolPolicy | null)?.isOwnerRequest !== false &&
            currentBot?.id === bot?.id &&
            (!currentBot || isOrdinaryOwnerHome(currentBot)) &&
            (!folderPath || localFolderPath(store(), location) === folderPath) &&
            (!verifiedWorker || workerOriginMatchesHome()) &&
            chatPersonOf(this, this.wiredBots(), record.sessionId).starter === 'owner' &&
            (currentAsks === undefined ||
              (currentAsks.length > 0 && currentAsks.every((asker) => asker.kind === 'owner')))
          )
        }
        if (verifiedWorker) {
          // A worker using a Bot Home as its workspace is still the assignee of its own dispatch.
          grants.principalKind = 'worker'
        }
        grants.ordinaryOwnerLaunch = ordinary
      }
    }
    let projectGithubScope: AgentSandboxLaunchOptions['githubBrokerScope']
    if (owner && !bot && !managedWorker && repo && worktree) {
      const policy = projectGithubLaunchPolicy(record.sessionId, record.lease.reservedSpawnToken)
      if ('githubProjectUnattended' in policy) {
        grants.githubProjectUnattended = true
      } else {
        const scope = githubBrokerScopeForRepo(repo)
        projectGithubScope = scope && { ...scope, ...policy }
      }
    }
    if (grants.ordinaryOwnerLaunch && mayUseOrdinaryOwnerLaunch(grants, process.platform)) {
      return grants
    }
    const restoredOwner = grants.ordinaryOwnerLaunch
    if (
      owner &&
      bot &&
      record.provider === 'codex' &&
      restoredOwner?.restoredQueueGithubBinding &&
      restoredOwner.current()
    ) {
      const binding = restoredOwner.restoredQueueGithubBinding
      const currentScope = () => {
        const currentBot = this.wiredBotLookup.byHome(record.location.workspaceId)
        const scope = currentBot && githubBrokerScopeForBotHome(currentBot, store())
        return currentBot?.id === bot.id &&
          scope &&
          queueGithubScopeBinding(bot.id, scope) === binding &&
          restoredOwner.current()
          ? scope
          : undefined
      }
      const scope = currentScope()
      if (scope) {
        recordBotOwnerGithubSend(record.sessionId, restoredOwner.messageId, {
          botId: bot.id,
          scope,
          currentScope
        })
        reserveBotOwnerGithubTurn(
          record.sessionId,
          restoredOwner.messageId,
          restoredOwner.spawnToken,
          restoredOwner.fence,
          true
        )
        delete restoredOwner.restoredQueueGithubBinding
      }
    }
    const turn = botOwnerGithubLaunch(record.sessionId, record.lease.reservedSpawnToken)
    if (owner && bot && turn && turn.botId === bot.id) {
      const scope = githubBrokerScopeForBotHome(bot, store())
      if (
        scope?.repository === turn.scope.repository &&
        scope.account === turn.scope.account &&
        scope.botProjectId === turn.scope.botProjectId &&
        scope.botGrantId === turn.scope.botGrantId
      ) {
        grants.githubBrokerScope = { ...scope, botTurnSpawnToken: turn.spawnToken }
      }
    } else if (
      owner &&
      !managedWorker &&
      !bot &&
      !repo &&
      isFloatingWorkspaceId(record.location.workspaceId)
    ) {
      grants.githubBrokerScope = githubBrokerScopeForHome(this.listRepos())
    }
    return worktree && repo
      ? ((await linkedWorktreeSandbox(repo.path, worktree.worktreePath, {
          ...grants,
          githubBrokerScope: bot
            ? grants.githubBrokerScope
            : managedWorker
              ? workerRepositoryScope(repo, grants)
              : projectGithubScope
        })) ?? grants)
      : grants
  }
}
