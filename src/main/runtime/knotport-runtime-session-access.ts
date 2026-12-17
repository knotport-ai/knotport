import { dispatchActsForOwnerOnly, localOwnerOrigin } from '../../shared/bots/bot-acts-for'
import {
  isOrdinaryOwnerHome,
  isVerifiedLocalOwnerExecution
} from '../security/ordinary-owner-authority'
import { isBackgroundSharedBotSession } from '../../shared/bots/bot-group'
import { BotGroupStore } from '../bots/bot-group-store'
import { isActivePeopleOwnerTurn } from '../bots/shared-groups/people-owner-turn-context'
import { linkedWorktreeSandbox } from '../security/linked-worktree-sandbox'
import { githubWorkerAuthority } from './orchestration/workers/launch/worker-github-authority'
import { markGithubManagedWorker } from '../security/github-worker-grant'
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
import { isSessionTainted } from '../security/taint-policy'
import { isKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address'
import { canonicalKnotportSessionId } from './orchestration/addressing/session-lineage/canonical-knotport-session-id'
import {
  isRecordedStructuredWorkerSession,
  resolveStructuredWorkerIdentityForSession
} from './orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { AgentSandboxLaunchOptions } from '../security/universal-agent-sandbox'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import type { WiredBot } from '../bots/bot-structured-session-wiring'
import type { RuntimeStore } from './construction/runtime-store-contract'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { KnotportRuntimeWithBots } from './knotport-runtime-bots'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  isConfinedTurnPolicy,
  type ResolvedTurnToolPolicy
} from '../bots/shared-groups/non-owner-tool-policy'

export abstract class KnotportRuntimeWithSessionAccess extends KnotportRuntimeWithBots {
  protected readonly wiredBotLookup = createBotLookupIndex(() => this.wiredBots())
  /** The bots on this host's store, read per call. */
  protected wiredBots(): readonly WiredBot[] {
    return this.store?.getBots?.() ?? []
  }

  abstract getSessionConfinementPolicy(sessionId: string): ResolvedTurnToolPolicy | null
  private sessionAuthority(record: AgentSessionRecord) {
    const bot = this.wiredBotLookup.byHome(record.location.workspaceId)
    const policy = this.getSessionConfinementPolicy(record.sessionId)
    const db = this.getOrchestrationDb()
    const asks = db.getBotConversationActsFor(record.sessionId)?.actsFor
    const confined = isConfinedTurnPolicy(policy) || record.sessionId.includes('-confined-')
    const ownerRequest = policy?.isOwnerRequest ?? true
    const worker = resolveStructuredWorkerIdentityForSession(record.sessionId, db)
    const managedWorker =
      worker !== null ||
      (isKnotportSessionId(record.sessionId) &&
        isRecordedStructuredWorkerSession(canonicalKnotportSessionId(record.sessionId), db))
    const dispatch = worker && db.getLatestDispatchForTerminal(worker.handle, worker.paneKey)
    const dispatchRevokedOrNonOwner = Boolean(
      managedWorker &&
      (!dispatch ||
        dispatch.capability_revoked_at !== null ||
        (dispatch.starter_person !== null && dispatch.starter_person !== 'owner') ||
        !dispatchActsForOwnerOnly(dispatch.acts_for) ||
        (dispatch.creator_turn_source === 'connector' && !dispatch.acts_for) ||
        db.isWorkerStopRequested(dispatch.id) ||
        isGroupTriggeredDispatch(db, dispatch))
    )
    const botOwnedByLocalOwner = !bot || isOrdinaryOwnerHome(bot)
    const localExecution =
      record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      record.location.wslDistro === null
    const isPeopleSession =
      isBackgroundSharedBotSession(record.sessionId) &&
      new BotGroupStore(db).memberOf(record.sessionId) === null
    const peopleOwnerVerified =
      !isPeopleSession ||
      (!confined && ownerRequest && isActivePeopleOwnerTurn(record.sessionId, bot?.id))
    const owner =
      localExecution &&
      ownerRequest &&
      !confined &&
      peopleOwnerVerified &&
      botOwnedByLocalOwner &&
      !dispatchRevokedOrNonOwner &&
      chatPersonOf(this, this.wiredBots(), record.sessionId).starter === 'owner' &&
      (localOwnerOrigin(asks) === 'owner' ||
        (asks === undefined &&
          ((!bot && !isBackgroundSharedBotSession(record.sessionId)) ||
            bot?.chatSessionId === record.sessionId ||
            isActivePeopleOwnerTurn(record.sessionId, bot?.id))))
    return { bot, managedWorker, dispatch, dispatchRevokedOrNonOwner, confined, owner }
  }

  isLocalOwnerChat(record: AgentSessionRecord): boolean {
    const { owner, managedWorker } = this.sessionAuthority(record)
    return owner && !managedWorker && !isSessionTainted(record.sessionId)
  }

  protected async resolveSessionSandbox(
    store: () => RuntimeStore,
    record: AgentSessionRecord
  ): Promise<AgentSandboxLaunchOptions> {
    const { bot, managedWorker, dispatch, dispatchRevokedOrNonOwner, confined, owner } =
      this.sessionAuthority(record)
    const db = this.getOrchestrationDb()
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
      principalKind: managedWorker ? 'worker' : bot ? 'bot' : 'worker',
      botId: bot?.id,
      botHomeDir: homes.find((entry) => entry.id === bot?.id)?.dir ?? null,
      botHomes: homes.map((entry) => entry.dir).filter((home): home is string => home !== null),
      actsFor: owner ? 'owner' : 'non_owner',
      blockOwnerHostWrites: dispatchRevokedOrNonOwner,
      tainted: isSessionTainted(record.sessionId),
      ...(confined ? { profile: 'confined-chat' as const } : {})
    }
    const worktree = splitWorktreeIdForFilesystem(record.location.workspaceId)
    const repo = worktree && store().getRepoForHost?.(worktree.repoId, LOCAL_EXECUTION_HOST_ID)
    if (managedWorker) {
      markGithubManagedWorker(record.sessionId)
      grants.githubWorkerDispatch = true
      grants.githubWorkerAuthority = owner
        ? githubWorkerAuthority(
            { requireStore: () => store() },
            db,
            dispatch || undefined,
            worktree?.repoId
          )
        : undefined
    }
    // Verified local owner sessions (all trigger sources & providers) execute natively without
    // Seatbelt, runtime-shims, or broker interception unless Nightly owner hardening is opted in.
    if (isVerifiedLocalOwnerExecution(grants)) {
      return grants
    }
    // Restricted / non-owner / confined / tainted / Nightly-hardened path:
    let projectGithubScope: AgentSandboxLaunchOptions['githubBrokerScope']
    if (owner && !bot && !managedWorker && repo && worktree) {
      projectGithubScope = githubBrokerScopeForRepo(repo)
    } else if (owner && bot) {
      grants.githubBrokerScope = githubBrokerScopeForBotHome(bot, store())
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
