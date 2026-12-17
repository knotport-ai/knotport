import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'
import { prepareAutomationInput } from '../security/taint-policy'
import { isBotAgent } from '../../shared/bot-types'
import type { Bot } from '../../shared/bot-types'
import { botHomeRootOf, type BotHomeHost } from './bot-home-chat-name'
import { botHome, botHomeActsFor, botHomeKey, type BotHomeOf } from '../../shared/bots/bot-home-of'
import { botHomeLifecycle } from './bot-home-lifecycle'
import { requireStructuredHost } from './bot-structured-host'
import { deliver, type BotChatSender, type BotRunFields, type Delivered } from './bot-chat-delivery'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { StructuredAgentTurnHost } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { StructuredAgentSessionCloseOutcome } from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import type { BotController } from './bot-controller'
import { closeReplacedBotChat, dropReplacedChatMail } from './bot-chat-replacement'
import type { QueuedCarryHost } from './bot-chat-queued-carry'
import {
  showBotSessionTab,
  syncBotSessionTabSnapshot,
  type BotSessionTabHost
} from './bot-session-tab-show'
import { switchBotHomeToDefault } from './bot-home-runtime-switch'
import { createRuntimeBotSessionPreflight } from './bot-session-provider-failover'
import { startBotSession } from './start-bot-session'
export {
  botWorkspaceSelector,
  startBotSession,
  closeBotSession,
  botOnAgent
} from './start-bot-session'

export { resolveBotSessionPermissionMode } from './bot-session-permission-mode'

export { BOT_CREATED_KICKOFF } from '../../shared/bot-created-kickoff'

export { requireStructuredHost } from './bot-structured-host'

export { botMessageBody, type BotChatSender, type BotRunFields } from './bot-chat-delivery'

export type BotChatHost = StructuredAgentTurnHost &
  BotHomeHost &
  QueuedCarryHost &
  BotSessionTabHost & { deps: { store: Partial<Pick<AgentSessionRecordStore, 'getRecord'>> } }

export type BotChatDependencies = {
  bots: Pick<BotController, 'list' | 'setHome'>
  /** Installs the native-chat host on first use. */
  host: () => Promise<BotChatHost>
  /** Creates `sessionId` at rest, with its tab, in the agent's home, acting for the Home's person; its
   *  first message starts it. */
  createChat: (bot: Bot, sessionId: string, of: BotHomeOf) => Promise<void>
  /** Shows the owner's Home tab again if it was closed. */
  showTab: (bot: Bot, sessionId: string) => Promise<void>
  /** Repairs a persisted-visible tab missing from the live snapshot without reloading durable visibility. */
  syncVisibleTab?: (host: BotChatHost, bot: Bot, sessionId: string) => boolean
  /** Stops the Chat and removes its tab; its history stays. A close that cannot be proven keeps the tab. */
  closeChat: (
    sessionId: string
  ) => Promise<Pick<StructuredAgentSessionCloseOutcome, 'stopped' | 'reason'>>
  /** Ends the mail a replaced Chat never read; its senders hear the bot started a new Chat. */
  dropUnreadMail: (bot: Bot, replacedSessionId: string | null) => Promise<void>
  /** Moves the owner's Home (when it has one) in place to the bot's default, then clears what it owed. */
  switchHome?: (host: BotChatHost, bot: Bot, sessionId: string | null) => Promise<void>
  /** Pre-flight provider failover before sending a message into an existing Bot session. */
  preflightSession?: (sessionId: string) => Promise<void>
}

// One change per Home at a time, so two first messages cannot each create one; two people's Homes
// never wait on each other. Sends into a named chat hold that chat's key, which a reset of it also takes.
const queues = new Map<string, Promise<void>>()

const homeLockKey = (botId: string, of: BotHomeOf) => `${botId}:${botHomeKey(of)}`

const sessionLockKey = (botId: string, root: string) => `${botId}:session:${root}`

export function botChatSessions(deps: BotChatDependencies) {
  const requireBot = (botId: string): Bot => {
    const bot = deps.bots.list().find((entry) => entry.id === botId)
    if (!bot) {
      throw new Error('bot_not_found')
    }
    return bot
  }

  const { replace, open, settle } = botHomeLifecycle(deps)

  type Locked<T> = (host: BotChatHost, bot: Bot) => Promise<T> | T
  const underLock = <T>(key: string, botId: string, work: Locked<T>): Promise<T> =>
    runKeyedSerializedOperation(queues, key, async () => work(await deps.host(), requireBot(botId)))

  /** The owner's Home is shown again if its tab was closed. A teammate's is returned as it is: it
   *  takes mail with its tab closed, so nothing reopens a tab the owner closed. */
  const shown = async (
    host: BotChatHost,
    bot: Bot,
    of: BotHomeOf,
    sessionId: string
  ): Promise<string> => {
    let shownBot = bot
    if (of === 'owner') {
      await deps.preflightSession?.(sessionId).catch(() => undefined)
      const provider = host.deps.store.getRecord?.(sessionId)?.provider
      if (provider && isBotAgent(provider)) {
        shownBot = { ...bot, agent: provider }
      }
    }
    // Already visible in the durable store: repair a missing live snapshot without reloading the host tab index.
    if (
      of === 'owner' &&
      (host.deps.store.isSessionTabVisible?.(sessionId) !== true ||
        deps.syncVisibleTab?.(host, shownBot, sessionId) === false)
    ) {
      await deps.showTab(shownBot, sessionId)
    }
    return sessionId
  }

  /** That person's Home session id, created on first use. */
  const ensure = (botId: string, of: BotHomeOf): Promise<string> =>
    underLock(homeLockKey(botId, of), botId, async (host, bot) =>
      shown(host, bot, of, await open(host, bot, of))
    )

  /** Runs `work` on the Home as `ensure` gives it, holding its lock through it, so a reset cannot
   *  retire the Home between choosing it and mailing it. */
  const withChat = <T>(
    botId: string,
    of: BotHomeOf,
    work: (sessionId: string) => Promise<T> | T
  ): Promise<T> =>
    underLock(homeLockKey(botId, of), botId, async (host, bot) =>
      work(await shown(host, bot, of, await open(host, bot, of)))
    )

  /** Starts a new Home for that person; the old conversation stops and leaves the tab bar but stays
   *  in history. Holds the retired Home's session key too, so a send into it can't race the close. */
  const reset = (botId: string, of: BotHomeOf): Promise<string> =>
    underLock(homeLockKey(botId, of), botId, async (host, bot) => {
      const retiring = botHome(bot, of)
      const key = sessionLockKey(botId, retiring ? botHomeRootOf(host)(retiring) : '')
      const sessionId = await runKeyedSerializedOperation(queues, key, () => replace(host, bot, of))
      return shown(host, bot, of, sessionId)
    })

  /** Holds `key` through admission only: the agent's start and the dispatch settle after it, so
   *  opening the Home, or the next send, never waits on a starting agent. */
  const deliverUnderLock = (
    key: string,
    botId: string,
    work: (host: BotChatHost, bot: Bot, admitting: StructuredAgentTurnHost) => Promise<Delivered>
  ): Promise<Delivered> => {
    let delivered: Promise<Delivered> | undefined
    return underLock(key, botId, async (host, bot) => {
      let admitted = (): void => {}
      const admission = new Promise<void>((resolve) => (admitted = resolve))
      const admitting: StructuredAgentTurnHost = {
        send: (...args) => host.send(...args).finally(admitted),
        waitForSendSettlement: (...args) => host.waitForSendSettlement(...args)
      }
      delivered = work(host, bot, admitting)
      await Promise.race([admission, delivered])
    }).then(() => delivered!)
  }

  /** Held through admission, so a reset cannot retire the Home between choosing and sending. Queues
   *  behind a running turn. `from` is absent for a person; `bot-created` is Knotport's own first turn;
   *  `card-answer` is an owner's click on a card, which the chat draws as nothing; `took-over` is
   *  Knotport's turn handing the bot a workspace.
   *  Returns the Chat it went to, and the fingerprint of the body it sent, which a queued card keeps
   *  until it is edited. */
  const send = (
    botId: string,
    of: BotHomeOf,
    text: string,
    from?: BotChatSender,
    run?: BotRunFields,
    beforeOpen?: (sessionId: string | undefined) => void
  ): Promise<Delivered> =>
    deliverUnderLock(homeLockKey(botId, of), botId, async (host, bot, admitting) => {
      let release: (() => void) | undefined
      try {
        const sessionId = await open(host, bot, of, (id) => {
          beforeOpen?.(id)
          if (id && run?.automationTaint) {
            release = prepareAutomationInput(id, run.automationTaint)
          }
        })
        if (!release && run?.automationTaint) {
          release = prepareAutomationInput(sessionId, run.automationTaint)
        }
        await deps.preflightSession?.(sessionId).catch(() => undefined)
        return await deliver(host, admitting, botId, sessionId, text, from, run)
      } finally {
        release?.()
      }
    })

  /** As `sendToChat`, into another of the bot's chats the caller already checked takes mail. */
  const sendToSession = async (
    botId: string,
    sessionId: string,
    text: string,
    run?: BotRunFields,
    from?: BotChatSender
  ): Promise<Delivered> => {
    const root = botHomeRootOf(await deps.host())(sessionId)
    return deliverUnderLock(sessionLockKey(botId, root), botId, async (host, _bot, admitting) => {
      const release = run?.automationTaint && prepareAutomationInput(sessionId, run.automationTaint)
      try {
        await deps.preflightSession?.(sessionId).catch(() => undefined)
        return await deliver(host, admitting, botId, sessionId, text, from, run)
      } finally {
        release?.()
      }
    })
  }

  /** An owner's card answer into `sessionId`, or into the Chat; `sending` runs as the host's send starts. */
  const sendCardAnswer = async (
    botId: string,
    sessionId: string | undefined,
    text: string,
    sending: () => void
  ): Promise<Delivered> => {
    const lock = sessionId
      ? sessionLockKey(botId, botHomeRootOf(await deps.host())(sessionId))
      : homeLockKey(botId, 'owner')
    return deliverUnderLock(lock, botId, async (host, bot, admitting) => {
      const send: StructuredAgentTurnHost['send'] = (...args) => {
        sending()
        return admitting.send(...args)
      }
      const chat = sessionId ?? (await open(host, bot, 'owner'))
      return deliver(host, { ...admitting, send }, botId, chat, text, 'card-answer')
    })
  }

  /** The owner's Home takes the move its owner chose with the new default, under the Home's lock. */
  const settleHomeSwitch = (botId: string): Promise<void> =>
    underLock(homeLockKey(botId, 'owner'), botId, (host, bot) => settle(host, bot))

  return {
    ensure,
    reset,
    withChat,
    sendToChat: send,
    sendToSession,
    sendCardAnswer,
    settleHomeSwitch
  }
}

export function runtimeBotChats(runtime: KnotportRuntimeService) {
  return botChatSessions({
    bots: runtime.bots,
    host: () => requireStructuredHost(runtime),
    createChat: async (bot, sessionId, of) => {
      await startBotSession(runtime, bot, {
        sessionId,
        actsFor: { actsFor: botHomeActsFor(bot, of) }
      })
    },
    showTab: (bot, sessionId) => showBotSessionTab(runtime, bot, sessionId),
    syncVisibleTab: (host, bot, sessionId) =>
      syncBotSessionTabSnapshot(runtime, host, bot, sessionId),
    closeChat: (sessionId) => closeReplacedBotChat(runtime, sessionId),
    dropUnreadMail: (bot, replaced) => dropReplacedChatMail(runtime, bot.id, replaced),
    switchHome: (host, bot, sessionId) => switchBotHomeToDefault(runtime, host, bot, sessionId),
    preflightSession: createRuntimeBotSessionPreflight(runtime)
  })
}
