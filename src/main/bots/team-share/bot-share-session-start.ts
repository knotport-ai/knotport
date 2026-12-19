// A teammate's New chat on a shared bot: their own chat on the agent they picked (else the bot's),
// acting for them, with no tab on the host: its tab is on their computer. An empty chat is reused
// only when it is already theirs, never the owner's or another teammate's.
import type { Bot } from '../../../shared/bot-types'
import type { BotShareCallerScope } from '../../runtime/rpc/callers/rpc-caller-scope'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { startBotSession } from '../bot-chat-session'
import { openEmptyBotChat, runtimeBotChatTreeHost } from '../bot-chat-tree-host'
import { botShareAsker, emptyChatReusableBy } from './bot-share-chats'
import { openBotShareNewChat } from './bot-share-new-chats'
import { OWNER_ACTS_FOR, type BotRequestPerson } from '../../../shared/bots/bot-acts-for'
import type { BotSessionStart } from '../bot-session-start'
import { applyBotSessionStartConfinement } from '../shared-groups/non-owner-confinement-enforcement'
import { resolveNonOwnerExternalTurnPolicy } from '../shared-groups/non-owner-external-turn-policy'
import { teammateTabListKey } from './teammate-rules'

function teammateConfinement(
  bot: Bot,
  asker: BotRequestPerson,
  accountId: string
): Pick<BotSessionStart, 'confined' | 'turnPolicy' | 'openAiDotsLaunch'> {
  const turnPolicy = resolveNonOwnerExternalTurnPolicy({
    botId: bot.id,
    scopeId: `team_share_${bot.id}_${accountId}`,
    requesterId: `knotport:${accountId}`,
    requesterName: asker.name,
    actsFor: [asker]
  })
  return {
    confined: true,
    turnPolicy,
    ...(bot.agent === 'openai-dots'
      ? { openAiDotsLaunch: { confined: true, attachKnotportMcp: false } }
      : {})
  }
}

export async function startBotShareSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  scope: BotShareCallerScope,
  /** Their device's id for this new chat: one chat per id, whether it comes live or held. */
  newChatId?: string,
  explicitAgent = false,
  fresh = false
): Promise<string> {
  if (!newChatId) {
    return await startNewBotShareSession(runtime, bot, scope, explicitAgent, fresh)
  }
  const viewer = scope.viewedBy
  return await openBotShareNewChat(
    runtime.getOrchestrationDb(),
    viewer
      ? {
          botId: bot.id,
          accountId: viewer === 'owner' ? 'owner' : viewer.accountId,
          newChatId,
          list: teammateTabListKey(scope)
        }
      : {
          botId: bot.id,
          accountId: scope.accountId,
          newChatId,
          // In the owner's workspace the same id opens a chat apart from their own list's.
          ...(scope.viewsOwnerList ? { list: 'owner' } : {})
        },
    () => startNewBotShareSession(runtime, bot, scope, explicitAgent, fresh)
  )
}

async function startNewBotShareSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  scope: BotShareCallerScope,
  explicitAgent: boolean,
  fresh: boolean
): Promise<string> {
  if (scope.viewsOwnerList) {
    // Their chat beside the owner's: theirs, listed with his; no one's empty chat is reused.
    const asker = botShareAsker(bot, scope)
    return await startBotSession(runtime, bot, {
      explicitAgent,
      actsFor: { actsFor: [asker], listHolder: 'owner' },
      ...teammateConfinement(bot, asker, scope.accountId)
    })
  }
  const viewer = scope.viewedBy
  if (viewer) {
    // The viewer's chat beside theirs: the viewer's, listed with theirs; no one's empty chat is reused.
    if (viewer === 'owner') {
      return await startBotSession(runtime, bot, {
        explicitAgent,
        actsFor: {
          actsFor: [...OWNER_ACTS_FOR],
          listHolder: teammateTabListKey(scope)
        }
      })
    }
    const asker = botShareAsker(bot, { ...scope, ...viewer })
    return await startBotSession(runtime, bot, {
      explicitAgent,
      actsFor: {
        actsFor: [asker],
        listHolder: teammateTabListKey(scope)
      },
      ...teammateConfinement(bot, asker, viewer.accountId)
    })
  }
  const asker = botShareAsker(bot, scope)
  const confinement = teammateConfinement(bot, asker, scope.accountId)
  const empty = fresh
    ? null
    : await openEmptyBotChat(
        runtimeBotChatTreeHost(runtime),
        bot,
        emptyChatReusableBy(runtime, scope)
      ).catch((error: unknown) => {
        console.error('[bots] failed to look for a teammate’s empty chat to reuse:', error)
        return null
      })
  if (empty) {
    await applyBotSessionStartConfinement(bot.agent, empty, confinement, runtime)
    return empty
  }
  return await startBotSession(runtime, bot, {
    explicitAgent,
    actsFor: { actsFor: [asker] },
    ...confinement
  })
}
