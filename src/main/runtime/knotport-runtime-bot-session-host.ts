import { linkedWorktreeSandbox } from '../security/linked-worktree-sandbox'
import { githubBrokerScopeForRepo } from '../security/github-broker-scope'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { chatPersonOf, isGroupTriggeredDispatch } from '../bots/team-share/chat-tab-person'
import { sandboxBotHome } from '../bots/bot-home'
import { isSessionTainted } from '../security/taint-policy'
import { resolveStructuredWorkerIdentityForSession } from './orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { AgentSandboxLaunchOptions } from '../security/universal-agent-sandbox'
import { botGroupSessionMembershipCurrent } from '../bots/bot-group-session-access'
import type { KnotportRuntimeService } from './knotport-runtime'
import { sessionRepliesInSlack } from '../external-conversations/external-conversation-links'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import { botLinkedSkillsFolder } from '../bots/bot-skill-projects'
import { botStructuredSessionWiring, type WiredBot } from '../bots/bot-structured-session-wiring'
import { botChatJournal } from '../bots/bot-chat-reads'
import type { RuntimeStore } from './construction/runtime-store-contract'
import type { AdmittedMessage } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import { isStructuredAttentionMuted } from './agent-session/lifecycle/structured-agent-session-mobile-attention'
import { readHostBotWorkspacePlace } from '../bots/bot-workspace-place'
import { loadedBotGroupHomeFolderIds } from '../bots/bot-group-runtime'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import type { BotWorkspacePlace } from '../../shared/bots/bot-spawned-agent-mute'
import { listeningClients } from './orchestration/federation/client-asks/client-ask-listeners'
import { KnotportRuntimeWithBots } from './knotport-runtime-bots'
import { cleanCloudServiceUrl } from '../../shared/network/cloud-service-url'
import {
  getKnotportCloudAuthConfig,
  isPackagedKnotportBuild
} from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { OpenAiDotsResolvedSessionConfig } from '../openai-dots/openai-dots-structured-session-adapter'
import type { BotOpenAiDotsLaunchOptions } from '../bots/bot-session-start'
import {
  isConfinedTurnPolicy,
  type ResolvedTurnToolPolicy
} from '../bots/shared-groups/non-owner-tool-policy'

/** The bot side of the structured chat host and phone attention, layered on the bots it reads. */
export abstract class KnotportRuntimeWithBotSessionHost extends KnotportRuntimeWithBots {
  protected abstract scrubBotToolSecrets(bot: WiredBot): Promise<void>

  /** A bot session's gate on a queued message; the runtime overrides it. */
  protected assertStructuredQueuedMessageAllowed(_sessionId: string, _messageId: string): void {}

  private readonly wiredBotLookup = createBotLookupIndex(() => this.wiredBots())
  private readonly openAiDotsSessionLaunch = new Map<string, BotOpenAiDotsLaunchOptions>()
  private readonly sessionConfinementPolicies = new Map<string, ResolvedTurnToolPolicy>()

  /** Records the frozen non-owner/UCP confinement policy for a structured Bot session. */
  setSessionConfinementPolicy(sessionId: string, policy: ResolvedTurnToolPolicy): void {
    if (isConfinedTurnPolicy(policy)) {
      this.sessionConfinementPolicies.set(sessionId, policy)
      return
    }
    if (!sessionId.includes('-confined-')) {
      this.sessionConfinementPolicies.delete(sessionId)
    }
  }

  /** Reads the active confinement policy for a structured Bot session, if any. */
  getSessionConfinementPolicy(sessionId: string): ResolvedTurnToolPolicy | null {
    return this.sessionConfinementPolicies.get(sessionId) ?? null
  }

  /** Releases per-session confinement policy overrides once a session stops. */
  clearSessionConfinementPolicy(sessionId: string): void {
    this.sessionConfinementPolicies.delete(sessionId)
  }

  /** Records fail-closed confinement and MCP attachment for a structured OpenAI Dots session. */
  setOpenAiDotsSessionLaunchOptions(sessionId: string, options: BotOpenAiDotsLaunchOptions): void {
    this.openAiDotsSessionLaunch.set(sessionId, {
      confined: options.confined === true,
      attachKnotportMcp: !options.confined && options.attachKnotportMcp === true
    })
  }

  /** Releases per-session OpenAI Dots launch overrides once a session stops. */
  clearOpenAiDotsSessionLaunchOptions(sessionId: string): void {
    this.openAiDotsSessionLaunch.delete(sessionId)
  }

  /** The linked-project skills folder every chat of the bot homed at this workspace loads. */
  botLinkedSkillsFolderOfHome(workspaceId: string | null | undefined): string | null {
    const bot = this.wiredBotLookup.byHome(workspaceId)
    // Unlinking every project hides its skills at once, before the folder's links are removed.
    return bot?.skillProjects?.length ? botLinkedSkillsFolder(bot.id) : null
  }

  /** The bots on this host's store, read per call. */
  protected wiredBots(): readonly WiredBot[] {
    return this.store?.getBots?.() ?? []
  }

  /** The structured host's bot side: their sessions' tools and memory, Look around, and the queued-message gate. */
  protected botStructuredSessionHostDeps(store: () => RuntimeStore) {
    return {
      owedItemAttachmentUploads: (stateDirectory: string, root: string) =>
        this.botItems.owedCommentAttachmentUploads(stateDirectory, root),
      ...botStructuredSessionWiring({
        store,
        botsAtInstall: this.store?.getBots?.() ?? [],
        bots: this.bots,
        chats: botChatJournal(),
        work: this.botWork,
        lookAround: this.lookAround,
        requestTurnEnded: (sessionId, turnId, ended) =>
          this.botSessions.turnEnded(sessionId, turnId, ended),
        turnReplied: (sessionId, turnId) => this.botSessions.turnReplied(sessionId, turnId),
        recentChats: (botId, sessionId) => this.botSessions.recentChats(botId, sessionId),
        unansweredQuestionNote: (...args) => this.botSessions.unansweredQuestionNote(...args),
        botChats: (bot, sessionId) => this.botSessions.chatsOf(bot, sessionId),
        pairedBotRosters: this.pairedBotRosters.read,
        clientName: (installationId) => listeningClients(this, installationId)[0]?.name ?? null,
        scrubToolSecrets: (bot) => this.scrubBotToolSecrets(bot)
      }),
      assertQueuedMessageAllowed: (sessionId: string, messageId: string) =>
        this.assertStructuredQueuedMessageAllowed(sessionId, messageId),
      onMessageAdmitted: (message: AdmittedMessage) => this.onChatMessageAdmitted(message),
      teammateListsChat: (sessionId: string, workspaceId: string) =>
        this.teammateListsChat(sessionId, workspaceId),
      // The read gate's group membership, so published command availability follows it.
      sessionMembershipCurrent: (sessionId: string) =>
        botGroupSessionMembershipCurrent(
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this abstract base is only ever instantiated as KnotportRuntimeService, its sole concrete subclass.
          this as unknown as KnotportRuntimeService,
          sessionId
        ),
      resolveSessionSandbox: async (
        record: AgentSessionRecord
      ): Promise<AgentSandboxLaunchOptions> => {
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
        const worker = owner && resolveStructuredWorkerIdentityForSession(record.sessionId, db)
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
          blockOwnerHostWrites: Boolean(
            worker && (!dispatch || isGroupTriggeredDispatch(db, dispatch))
          ),
          tainted: isSessionTainted(record.sessionId)
        }
        const worktree = splitWorktreeIdForFilesystem(record.location.workspaceId)
        const repo = worktree && store().getRepoForHost?.(worktree.repoId, LOCAL_EXECUTION_HOST_ID)
        return worktree && repo
          ? ((await linkedWorktreeSandbox(repo.path, worktree.worktreePath, {
              ...grants,
              githubBrokerScope: githubBrokerScopeForRepo(repo)
            })) ?? grants)
          : grants
      },
      confinedSessionPolicy: (sessionId: string): ResolvedTurnToolPolicy | null =>
        this.getSessionConfinementPolicy(sessionId),
      resolveOpenAiDotsSessionConfig: (
        record: AgentSessionRecord
      ): OpenAiDotsResolvedSessionConfig => {
        const bot = this.wiredBotLookup.byHome(record.location.workspaceId)
        const actsFor = this.getOrchestrationDb().getBotConversationActsFor(
          record.sessionId
        )?.actsFor
        const launchOverride = this.openAiDotsSessionLaunch.get(record.sessionId)
        const confined =
          launchOverride?.confined === true ||
          record.sessionId.includes('-confined-') ||
          (actsFor !== undefined && actsFor.some((asker) => asker.kind !== 'owner'))
        const remoteBot = bot?.remoteBot
          ? {
              ...bot.remoteBot,
              attachKnotportMcp: confined
                ? false
                : launchOverride !== undefined
                  ? launchOverride.attachKnotportMcp
                  : bot.remoteBot.attachKnotportMcp
            }
          : undefined
        const authConfig = getKnotportCloudAuthConfig()
        const cloudApiBaseUrl = authConfig.configured
          ? authConfig.config.apiBaseUrl
          : isPackagedKnotportBuild()
            ? null
            : cleanCloudServiceUrl(process.env.KNOTPORT_CLOUD_API_URL, true)
        return {
          ...(bot ? { botId: bot.id } : {}),
          ...(remoteBot ? { remoteBot } : {}),
          confined,
          cloudApiBaseUrl
        }
      }
    }
  }

  abstract onChatMessageAdmitted(message: AdmittedMessage): void

  abstract isWorkspaceNotificationMuted(workspaceId: string): boolean

  readBotWorkspacePlace(
    workspaceId: string,
    executionHostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
  ): BotWorkspacePlace {
    return readHostBotWorkspacePlace(this.store, workspaceId, executionHostId, () =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this abstract base is only ever instantiated as KnotportRuntimeService.
      loadedBotGroupHomeFolderIds(this as unknown as KnotportRuntimeService)
    )
  }

  /** A chat's phone attention: muted by its workspace's filters or its bot's switches, with its group room. */
  protected botAttentionDeliveryDeps() {
    const isWorkspaceMuted = (id: string) => this.isWorkspaceNotificationMuted(id)
    type Muted = Parameters<typeof isStructuredAttentionMuted>
    return {
      isMuted: (scope: Muted[1], news: Muted[2]) =>
        isStructuredAttentionMuted(
          { isWorkspaceMuted, bots: () => this.wiredBotLookup.byHomeList(scope.workspaceId) },
          scope,
          news
        ),
      readBotWorkspacePlace: (scope: Muted[1]) =>
        this.readBotWorkspacePlace(scope.workspaceId, scope.executionHostId),
      readBotGroupRoom: (sessionId: string) => this.botSessions.groupRoomOf(sessionId),
      repliesInSlack: (id: string) => !!this.store && sessionRepliesInSlack(this.store, id)
    }
  }
}
