import { followingHomePermission } from '../bots/bot-home-permission-sync'
import { botGroupSessionMembershipCurrent } from '../bots/bot-group-session-access'
import type { KnotportRuntimeService } from './knotport-runtime'
import { sessionRepliesInSlack } from '../external-conversations/external-conversation-links'
import { botLinkedSkillsFolder } from '../bots/bot-skill-projects'
import { botStructuredSessionWiring, type WiredBot } from '../bots/bot-structured-session-wiring'
import { botChatJournal } from '../bots/bot-chat-reads'
import { botWorkWithItemTurns } from '../bots/bot-item-handling'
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
import { KnotportRuntimeWithSessionAccess } from './knotport-runtime-session-access'
import { agentModelCatalogStore } from '../native-chat/agent-model-catalog/agent-model-catalog-store'
import { readSessionMeterReadings } from './orchestration/meter/host-meter'
import type { BotMeterReadings } from '../bots/bot-turn-context'

/** The bot side of the structured chat host and phone attention, layered on the bots it reads. */
export abstract class KnotportRuntimeWithBotSessionHost extends KnotportRuntimeWithSessionAccess {
  protected abstract scrubBotToolSecrets(bot: WiredBot): Promise<void>

  /** A bot session's gate on a queued message; the runtime overrides it. */
  protected assertStructuredQueuedMessageAllowed(_sessionId: string, _messageId: string): void {}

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

  /** Host resources are the owner's: a confined chat, or one acting for anyone but the owner, gets
   *  no meter, as `knotport resources` answers only on this computer. */
  private async botMeterReadings(sessionId: string): Promise<BotMeterReadings | null> {
    const actsFor = this.getOrchestrationDb().getBotConversationActsFor(sessionId)?.actsFor
    if (
      this.getSessionConfinementPolicy(sessionId)?.confined ||
      sessionId.includes('-confined-') ||
      (actsFor !== undefined && actsFor.some((asker) => asker.kind !== 'owner'))
    ) {
      return null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this abstract base is only ever instantiated as KnotportRuntimeService, its sole concrete subclass.
    return readSessionMeterReadings(this as unknown as KnotportRuntimeService, sessionId)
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
        work: botWorkWithItemTurns(this.botWork, () => this.botItems?.handling),
        lookAround: this.lookAround,
        requestTurnEnded: (sessionId, turnId, ended) =>
          this.botSessions.turnEnded(sessionId, turnId, ended),
        turnReplied: (sessionId, turnId) => this.botSessions.turnReplied(sessionId, turnId),
        turnEndedRows: (sessionId, turnId, readItems) =>
          this.botSessions.turnEndedRows(sessionId, turnId, readItems),
        recentChats: (botId, sessionId) => this.botSessions.recentChats(botId, sessionId),
        unansweredQuestionNote: (...args) => this.botSessions.unansweredQuestionNote(...args),
        ownerOnlyChat: (sessionId) => this.botSessions.ownerOnlyChat(sessionId),
        liveModelCatalog: (agent) => agentModelCatalogStore.latestListing(agent),
        botChats: (bot, sessionId) => this.botSessions.chatsOf(bot, sessionId),
        pairedBotRosters: this.pairedBotRosters.read,
        clientName: (installationId) => listeningClients(this, installationId)[0]?.name ?? null,
        meterReadings: (sessionId) => this.botMeterReadings(sessionId),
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
      resolveSessionSandbox: (record: AgentSessionRecord) =>
        this.resolveSessionSandbox(store, record),
      homePermission: (record: AgentSessionRecord, provider: string) => {
        const bot = this.wiredBotLookup.byHome(record.location.workspaceId)
        return bot?.chatSessionId === record.sessionId
          ? followingHomePermission(this, bot, record, provider, store().getSettings())
          : null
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
