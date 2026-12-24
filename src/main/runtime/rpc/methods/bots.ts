import { BOT_LIST_METHODS } from './bots-list-methods'
import { rememberExplicitAgent } from '../../../bots/bot-explicit-agent'
import { createRuntimeBotSessionPreflight } from '../../../bots/bot-session-provider-failover'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import {
  BotActivityRead,
  BotAvatarRead,
  BotAvatarUpload,
  BotChatReset,
  BotDelete,
  BotSessionStart,
  BotSkillProjectsScan,
  BotUpdate,
  type BotChatResetParams
} from '../../../../shared/rpc-contract/bots-params'
import {
  BotSlackIconUpload,
  BotSlackIconWanted
} from '../../../../shared/rpc-contract/bot-avatar-params'
import { composioSetupHomes } from '../../../composio/composio-setup-homes'
import { googleSetupRuns } from '../../../google/google-setup-runs'
import { readSharedBotActivity } from '../../../bots/bot-activity-host'
import { runtimeBotChats, startBotSession, botOnAgent } from '../../../bots/bot-chat-session'
import { botOnSetup } from '../../../../shared/bots/bot-agent-setup'
import { showBotSessionTab } from '../../../bots/bot-session-tab-show'
import { openEmptyBotChat, runtimeBotChatTreeHost } from '../../../bots/bot-chat-tree-host'
import { forgetDeletedBotTools } from './bots-tools'
import { composioBotsOf } from './bots-composio'
import { BOT_CREATE_METHOD } from './bots-create'
import { updateBot } from './bots-update'
import { BOT_AVATAR_STUDIO_METHODS } from './bots-avatar-studio'
import { BOT_AGENT_CHOICES_METHOD, hostOffersNewChatAgent } from './bots-agent-choices'
import { BOT_CHAT_TOPIC_METHODS } from './bots-chat-topics'
import { BOT_CHATS_METHODS } from './bots-chats'
import { BOT_CHAT_SIDEBAR_METHOD } from './bots-chat-sidebar'
import { BOT_CHAT_TREE_METHODS } from './bots-chat-tree'
import { BOT_MEMORY_METHODS } from './bots-memory'
import { BOT_KICKOFF_METHODS } from './bots-kickoff'
import { newHomeChatOf } from './bots-caller-home'
import { createChatKnotportSessionIdResolver } from '../../orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { namedOrCallerBot } from './bots-caller-bot'
import { releaseDeletedBotLinks } from './bots-home-release'
import { dropUnreadBotRequests } from './orchestration/messaging/bot-request-outcome'
import { defineMethod, type RpcContext, notShared } from '../core'
import { assertBotAllowsMultiChat } from '../../../bots/chief-of-staff/single-session-guard'
import { botSkillProjectViews } from '../../../bots/bot-skill-projects'
import { botOwnSkillsView } from '../../../bots/bot-own-skills'
import { botHomeFolder } from '../../../bots/bot-home'
import { OWNER_ACTS_FOR } from '../../../../shared/bots/bot-acts-for'
import { refuseUnsavedFolderDrafts } from '../../repositories/folder-workspace-deletion'
import { botShareScopeOf, emptyChatReusableBy } from '../../../bots/team-share/bot-share-chats'
import { startBotShareSession } from '../../../bots/team-share/bot-share-session-start'
import { botShareScopedView } from '../../../bots/team-share/bot-share-scoped-view'

/** New Home Chat: from Knotport, a script, or the bot's own Home Chat, whatever started its turn. */
async function newHomeChat(params: BotChatResetParams, context: RpcContext) {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const { bot, caller, callerBot } = namedOrCallerBot(params, context)
  assertBotAllowsMultiChat(bot, 'reset')
  const of = newHomeChatOf({
    scope: botShareScopeOf(context),
    bot,
    caller,
    callerBot,
    rootOf: createChatKnotportSessionIdResolver()
  })
  // Its old Home's queued messages move over; requests it never read are dropped.
  const sessionId = await runtimeBotChats(runtime).reset(bot.id, of)
  return { sessionId }
}

// Off, nothing creates a bot or opens its Chat; listing, editing and deleting stay.
export const BOT_METHODS = [
  ...BOT_LIST_METHODS,
  BOT_CREATE_METHOD,
  BOT_AGENT_CHOICES_METHOD,
  ...BOT_AVATAR_STUDIO_METHODS,
  ...BOT_CHATS_METHODS,
  ...BOT_CHAT_TOPIC_METHODS,
  ...BOT_CHAT_TREE_METHODS,
  BOT_CHAT_SIDEBAR_METHOD,
  ...BOT_MEMORY_METHODS,
  defineMethod({
    name: 'bots.update',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotUpdate,
    handler: updateBot
  }),
  defineMethod({
    name: 'bots.skillProjects.scan',
    ...notShared('workspace'),
    params: BotSkillProjectsScan,
    handler: async (params, { runtime }) => {
      const bot = params.botId
        ? runtime.bots.list().find((entry) => entry.id === params.botId)
        : undefined
      const [projects, own] = await Promise.all([
        botSkillProjectViews(params.repoIds, runtime.listRepos()),
        bot ? botOwnSkillsView(botHomeFolder(bot)) : undefined
      ])
      return own ? { projects, own } : { projects }
    }
  }),
  defineMethod({
    name: 'bots.avatar.upload',
    ...notShared('workspace'),
    params: BotAvatarUpload,
    handler: async (params, { runtime }) => ({
      bot: await runtime.bots.setAvatarImage(
        params.botId,
        Buffer.from(params.png, 'base64'),
        params.svg
      )
    })
  }),
  defineMethod({
    name: 'bots.avatar.read',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotAvatarRead,
    handler: async (params, { runtime }) => ({
      png: (await runtime.bots.readAvatarImage(params.botId))?.toString('base64') ?? null,
      svg: await runtime.bots.readAvatarDrawing(params.botId)
    })
  }),
  defineMethod({
    name: 'bots.avatar.slackIcon.wanted',
    ...notShared('workspace'),
    params: BotSlackIconWanted,
    handler: (params, { runtime }) => runtime.bots.slackIcons.wanted(params.botId, params.look)
  }),
  defineMethod({
    name: 'bots.avatar.slackIcon.upload',
    ...notShared('workspace'),
    params: BotSlackIconUpload,
    handler: async (params, { runtime }) => ({
      stored: await runtime.bots.slackIcons.store(
        params.botId,
        params.look,
        Buffer.from(params.png, 'base64')
      )
    })
  }),
  defineMethod({
    name: 'bots.activity',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotActivityRead,
    handler: async (params, context) => ({
      activity:
        (await botShareScopedView(context)?.['bots.activity']()) ??
        (await readSharedBotActivity(context.runtime, params.botId))
    })
  }),
  defineMethod({
    name: 'bots.delete',
    ...notShared('workspace'),
    params: BotDelete,
    handler: async (params, { runtime }) => {
      const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
      if (bot) {
        // Before anything goes: its home's purge would drop unsaved editor text, as on the desktop.
        refuseUnsavedFolderDrafts(runtime.requireStore(), bot.folderWorkspaceId)
        // Listed first so a crash mid-delete still cleans up; nothing goes while the bot is here.
        await composioBotsOf(runtime).willDelete(bot.id)
        await forgetDeletedBotTools(runtime, bot)
      }
      const deleted = await runtime.bots.delete(params)
      if (bot) {
        releaseDeletedBotLinks(runtime, bot)
        await composioBotsOf(runtime).forget(bot.id)
      }
      await dropUnreadBotRequests(runtime, params.botId, 'deleted')
      googleSetupRuns().forget(params.botId)
      await composioSetupHomes().forget(params.botId)
      return deleted
    }
  }),
  ...BOT_KICKOFF_METHODS,
  defineMethod({
    name: 'bots.chat.reset',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotChatReset,
    handler: newHomeChat
  }),
  defineMethod({
    // A new conversation beside the Chat, started the way the bot's thread sessions are.
    name: 'bots.session.start',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotSessionStart,
    handler: async (params, context) => {
      const { runtime } = context
      runtime.bots.assertEnabled()
      const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new Error('bot_not_found')
      }
      assertBotAllowsMultiChat(bot, 'extra')
      const onAgent = botOnAgent(bot, params.agent)
      const targetBot = params.launch
        ? botOnSetup(onAgent, { agent: onAgent.agent, launch: params.launch })
        : onAgent
      const opened = async (sessionId: string, reused = false) => {
        if (params.agent) {
          rememberExplicitAgent(runtime, sessionId, params.agent)
        } else if (reused) {
          await createRuntimeBotSessionPreflight(runtime)(sessionId).catch(() => undefined)
        }
        return { sessionId }
      }
      const share = botShareScopeOf(context)
      if (share) {
        // A teammate picks from the agents the owner's + menu offers, and no other.
        if (
          targetBot.agent !== bot.agent &&
          !(await hostOffersNewChatAgent(runtime, targetBot.agent))
        ) {
          throw new Error('agent_not_offered')
        }
        return opened(
          await startBotShareSession(
            runtime,
            targetBot,
            share,
            params.newChatId,
            params.agent !== undefined,
            params.launch !== undefined
          )
        )
      }
      // A private input source or explicit launch seed needs a fresh chat even when a blank one is open.
      const host = runtimeBotChatTreeHost(runtime)
      const reusable = emptyChatReusableBy(runtime, null)
      const empty =
        params.fresh || params.launch !== undefined
          ? null
          : await openEmptyBotChat(host, targetBot, reusable).catch((error: unknown) => {
              console.error('[bots] failed to look for an empty chat to reuse:', error)
              return null
            })
      if (empty === null) {
        const launch = {
          explicitAgent: params.agent !== undefined,
          actsFor: { actsFor: [...OWNER_ACTS_FOR] },
          useBotDefaults: params.fresh
        }
        return opened(await startBotSession(runtime, targetBot, launch))
      }
      await showBotSessionTab(runtime, targetBot, empty).catch((error: unknown) =>
        console.error('[bots] reused chat tab was not opened:', error)
      )
      return opened(empty, true)
    }
  })
]
