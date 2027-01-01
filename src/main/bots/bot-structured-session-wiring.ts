import {
  workerLaunchInstructions,
  workerLaunchedInstructions
} from '../runtime/orchestration/workers/launch/worker-protocol'
import { botBackgroundPolicy } from './quadrant-session'
// A host's structured-session wiring for bots: preambles, own tools, the turn context, and look-around turns.
import type { Bot } from '../../shared/bot-types'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import { botHomeFolder, localBotHomeFilesystem } from './bot-home'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import {
  sessionHostMcpChanges,
  sessionLaunchToolsChanged,
  sessionLaunchToolsOutdated,
  sessionMcpLaunchTools,
  type SessionLaunchedTools
} from '../mcp-servers/session-mcp-launch'
import { botHostMcpGrantAccess } from '../context-adapters/connector-grants'
import { grantsOfBot } from '../context-adapters/connector-policy-store'
import { sessionHostMcpDelivered } from '../mcp-servers/session-host-mcp-delivery'
import { createBotTurnContext } from './bot-turn-context'
import { botCodeWork } from '../../shared/bots/bot-code-work'
import { botFirstRunRules, botSessionAgent } from './bot-preamble'
import { botHarnessProfileContext, botSessionHarnessProfile } from './bot-harness-profile'
import { botSessionRepoContext } from './repo-context/bot-session-repo-context'
import { botOwnSkillFolders, linkBotOwnSkills } from './bot-own-skills'
import { botSessionInstructions } from './bot-session-instructions'
import { createBotSessionMentions } from './bot-session-mentions'
import {
  botLinkedSkillsFolder,
  linkedSkillListing,
  linkedSkillProjects
} from './bot-skill-projects'
import {
  linkedSkillsSection,
  NO_LINKED_SKILLS,
  type LinkedSkills
} from '../native-chat/native-chat-skill-roots'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  mergeBotEffectiveSkillRepoIds,
  resolveBotProjectRuntimeEnv
} from './bot-project-runtime-env'
import type { BotSessionWiringDeps } from './bot-session-wiring-deps'
export { type WiredBot } from './bot-session-wiring-deps'

/** The agents that reload a watched skills folder mid-chat (checked on Claude 2.1.319, Codex 0.163). */
const LIVE_SKILLS_PROVIDERS = new Set(['claude', 'codex'])

export function botStructuredSessionWiring(
  deps: BotSessionWiringDeps
): Required<
  Pick<
    StructuredAgentSessionRuntimeDeps,
    | 'resolveSessionInstructions'
    | 'resolveSessionEnv'
    | 'resolveSessionToolServers'
    | 'launchTools'
    | 'resolveSessionLinkedSkills'
    | 'resolveSessionOwnSkills'
    | 'prepareSessionLinkedSkills'
    | 'reportSessionLinkedSkills'
    | 'prepareSessionLaunch'
    | 'turnContext'
    | 'readOnlySession'
    | 'quietTurnEnd'
    | 'isBotHome'
  >
> {
  const lookup = createBotLookupIndex(() => deps.store().getBots?.() ?? [])
  const botById = (botId: string): Bot | undefined => lookup.byId(botId)
  /** Only a new bot's Chat runs first run; its automations and threads run in the same home without. */
  const inFirstRun = (botId: string, sessionId: string): boolean => {
    const bot = botById(botId)
    return bot?.firstRun === true && bot.chatSessionId === sessionId
  }
  /** The projects each session's launch scanned, so a later link is told apart from them. */
  const launchScans = new Map<string, readonly string[] | null>()
  /** The tools each chat's running agent launched with; a chat with none here never refreshes.
   *  Every chat that got host servers is here, so the oldest fall out past a bound. */
  const launchedTools = new BoundedMap<string, SessionLaunchedTools>({ maxEntries: 2_000 })
  /** Chats whose agent loaded the bot's folder and rereads it: a change needs only the names. */
  const liveSkills = new Set<string>()
  const harnessProfile = (
    bot: Bot,
    session: Partial<Pick<AgentSessionRecord, 'provider' | 'options'>>
  ) =>
    botSessionHarnessProfile(
      process.env,
      botHarnessProfileContext(bot, session, deps.liveModelCatalog)
    )
  const codeWork = (botId: string) => botCodeWork(botById(botId), deps.store().getSettings?.())
  const turnContext = createBotTurnContext(
    localBotHomeFilesystem,
    {
      rules: (botId, sessionId) => {
        const bot = inFirstRun(botId, sessionId) ? botById(botId) : null
        return bot ? botFirstRunRules(harnessProfile(bot, {})) : null
      },
      ownerTurnEnded: (botId, sessionId) => {
        if (inFirstRun(botId, sessionId)) {
          void deps.bots.endFirstRun(botId, sessionId).catch(() => {})
        }
      }
    },
    deps.chats,
    (sessionId, message, botId) => deps.work.turnNote(sessionId, message, botId),
    deps.bots.memory,
    {
      projects: (botId) => botById(botId)?.skillProjects ?? null,
      launchScanned: (sessionId) => launchScans.get(sessionId) ?? null,
      listed: async (botId, projects, sessionId) => {
        const repos = deps.store().getRepos()
        if (!liveSkills.has(sessionId)) {
          const linked = await linkedSkillListing(projects, repos)
          return linkedSkillsSection(linked, linked)
        }
        // The running agent rereads the folder, so it is brought up to date before the names go.
        const linked = await linkedSkillProjects(
          { skillProjects: [...projects] },
          repos,
          botLinkedSkillsFolder(botId)
        )
        return linkedSkillsSection(linked.projects, [], true)
      }
    },
    deps.recentChats,
    deps.unansweredQuestionNote,
    (botId) => botById(botId)?.name ?? null,
    deps.meterReadings,
    undefined,
    botSessionRepoContext(deps, botById),
    codeWork
  )
  // The host's bots at install move their saved values out now, not when each next launches.
  const scrub = deps.scrubToolSecrets
  if (scrub) {
    void Promise.allSettled((deps.botsAtInstall ?? []).map((bot) => scrub(bot))).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          console.warn(
            "[bots] moving a bot's saved tool values failed; its next launch retries",
            result.reason
          )
        }
      }
    })
  }
  const botOfRecord = (record: AgentSessionRecord): Bot | null =>
    lookup.byHome(record.location.workspaceId)
  /** The bot's linked-skills folder brought up to date; rejects when it can't be. */
  const syncLinkedSkills = (bot: Bot): Promise<LinkedSkills> => {
    const store = deps.store()
    const effectiveSkillProjects = mergeBotEffectiveSkillRepoIds(bot, store)
    return linkedSkillProjects(
      { ...bot, skillProjects: effectiveSkillProjects },
      store.getRepos(),
      botLinkedSkillsFolder(bot.id)
    )
  }
  return {
    resolveSessionInstructions: (record, launchDirectory, linkedSkills, eachStart) => {
      const bot = botOfRecord(record)
      if (!bot) {
        return Promise.resolve(workerLaunchInstructions(record))
      }
      return botSessionInstructions(
        turnContext,
        [bot],
        { ...record, instructionsEachStart: eachStart },
        launchDirectory,
        linkedSkills,
        undefined,
        harnessProfile(bot, record),
        codeWork(bot.id)
      )
    },
    resolveSessionEnv: async (record) => {
      const bot = botOfRecord(record)
      if (!bot?.projectId) {
        return {}
      }
      // Never seal owner project secrets into a long-lived bot child process that can serve mixed principals.
      const resolved = await resolveBotProjectRuntimeEnv({
        bot,
        store: deps.store(),
        isOwnerTurn: false
      })
      return resolved.env
    },
    // The agent turned its roots down after launch: its next turn gets the list.
    reportSessionLinkedSkills: (sessionId, linkedSkills) => {
      // Later links reach it as a list with paths; an empty folder left it nothing to resend.
      liveSkills.delete(sessionId)
      if (linkedSkills !== null) {
        turnContext.linkedSkillsLaunched(sessionId, linkedSkills, false)
      }
    },
    // Every launch of a bot's chat, Look around too: a copy left in its config would be readable by it.
    prepareSessionLaunch: async (record) => {
      const bot = botOfRecord(record)
      if (bot) {
        await deps.scrubToolSecrets?.(bot)
        await linkBotOwnSkills(botHomeFolder(bot), {
          agent: botSessionAgent(bot.agent, record.provider)
        }).catch((error: unknown) => {
          console.warn("[bots] the bot's own skills could not be linked", bot.id, error)
        })
      }
    },
    // Every session: a bot's own tools in its home, and the host's MCP servers where they're on.
    resolveSessionToolServers: async (record, launchDirectory, relays, spawnToken) => {
      const { tools, launched } = await sessionMcpLaunchTools(
        botOfRecord(record),
        record,
        launchDirectory,
        {
          relays,
          ...(spawnToken ? { spawnToken } : {}),
          isHostMcpEnabled: () => {
            const current = botOfRecord(record)
            return (
              current !== null &&
              botHostMcpGrantAccess(grantsOfBot(current), current.id).kind !== 'off'
            )
          }
        }
      )
      if (launched) {
        launchedTools.set(record.sessionId, launched)
      } else {
        launchedTools.delete(record.sessionId)
      }
      return tools
    },
    launchTools: {
      changed: async (sessionId) => {
        const launched = launchedTools.get(sessionId)
        return (
          launched !== undefined &&
          (await sessionLaunchToolsChanged(launched, sessionHostMcpDelivered(sessionId)))
        )
      },
      outdated: (sessionId) => {
        const launched = launchedTools.get(sessionId)
        return launched !== undefined && sessionLaunchToolsOutdated(launched)
      },
      hostChanges: async (sessionId) => {
        const launched = launchedTools.get(sessionId)
        return launched
          ? sessionHostMcpChanges(launched, sessionHostMcpDelivered(sessionId))
          : new Map()
      }
    },
    resolveSessionOwnSkills: async (record) => {
      const bot = botOfRecord(record)
      return bot
        ? botOwnSkillFolders(botHomeFolder(bot)).catch((error: unknown) => {
            console.warn("[bots] the bot's own skills could not be read", bot.id, error)
            return []
          })
        : []
    },
    prepareSessionLinkedSkills: async (record) => {
      const bot = botOfRecord(record)
      return bot ? syncLinkedSkills(bot) : NO_LINKED_SKILLS
    },
    resolveSessionLinkedSkills: async (record) => {
      const bot = botOfRecord(record)
      if (!bot) {
        return NO_LINKED_SKILLS
      }
      try {
        const linked = await syncLinkedSkills(bot)
        launchScans.set(record.sessionId, bot.skillProjects ?? null)
        if (LIVE_SKILLS_PROVIDERS.has(record.provider)) {
          liveSkills.add(record.sessionId)
        } else {
          liveSkills.delete(record.sessionId)
        }
        return linked
      } catch (error) {
        // The chat starts without the folder; its turns list the skills instead.
        console.warn('[bots] linked project skills could not be prepared', bot.id, error)
        launchScans.delete(record.sessionId)
        liveSkills.delete(record.sessionId)
        return NO_LINKED_SKILLS
      }
    },
    turnContext: {
      ...turnContext,
      launchedInstructions: (sessionId) =>
        workerLaunchedInstructions(sessionId) ??
        turnContext.launchedInstructions?.(sessionId) ??
        null,
      mentions: createBotSessionMentions({
        botById,
        botChats: deps.botChats,
        pairedBotRosters: deps.pairedBotRosters,
        clientName: deps.clientName
      }),
      handedOver: (sessionId, message) => {
        deps.work.handedOver(sessionId, message)
        turnContext.handedOver?.(sessionId, message)
      },
      turnEnded: (sessionId, turnId, readItems, writeNote, ended) => {
        deps.work.turnEnded(sessionId)
        deps.requestTurnEnded?.(sessionId, turnId, ended)
        turnContext.turnEnded?.(sessionId, turnId, readItems, writeNote)
        deps.turnEndedRows?.(sessionId, turnId, readItems)
      },
      turnReplied: deps.turnReplied
    },
    ...botBackgroundPolicy(deps.lookAround),
    isBotHome: (workspaceId) => lookup.byHome(workspaceId) !== null
  }
}
