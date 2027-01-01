// The runtime's one Look around runner, shared by the scheduler tick, Look now and a bot's onboarding.
import {
  onSavedAccountSelected,
  selectedSavedAccount
} from '../providers/accounts/selected-saved-account'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { AutomationService } from '../automations/automation-service'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { botTurns, runtimeBotAutomationSessions } from './bot-automation-sessions'
import { systemBackgroundRunPower } from './bot-background-run-power'
import { requireStructuredHost } from './bot-chat-session'
import { tickAttention } from '../attention/runtime-attention'
import { writeInChat } from './bot-chat-status-line'
import { botLookAround } from '../../shared/bots/bot-look-around'
import { lookAroundOffNoteBody } from '../../shared/bots/bot-look-around-off-note'
import {
  limitedLookContinuesInItsChat,
  LOOK_FAILURES_TO_TURN_OFF,
  supersededLimitedLooks
} from './bot-look-around-failures'
import { lookAroundPrompt } from './bot-look-around-prompt'
import { BotLookAroundRunner } from './bot-look-around-runner'
import { watchContinuedLooks } from './bot-look-around-continued'
import { closeSupersededLooks } from './bot-superseded-look-close'
import { watchBotTurnEnds } from './bot-run-turn-watch'
import { runUsageLimitOf } from './bot-run-usage-limit'
import { stillProposedBeside } from './goals/goal-suggestion-mirror'
import { bindGoalsToAutomations } from './goals/goals-runtime'
import { tickBotDream } from './memory/dream-runtime'
import { scopeRoleOf } from './scope/bot-scope-brief'
import { readBotScope } from './scope/bot-scope-host'

const runners = new WeakMap<object, BotLookAroundRunner>()
const continuedLookWatches = new WeakSet<object>()

export function isRegisteredLookOpening(
  runtime: KnotportRuntimeService,
  botId: string,
  sessionId: string,
  clientMessageId: string
): boolean {
  return runners.get(runtime)?.ownsOpening(botId, sessionId, clientMessageId) ?? false
}

export function runtimeLookAroundRunner(runtime: KnotportRuntimeService): BotLookAroundRunner {
  watchContinuedLooksOnce(runtime)
  const existing = runners.get(runtime)
  if (existing) {
    return existing
  }
  const runner = new BotLookAroundRunner({
    bots: () => (runtime.bots.enabled() ? runtime.bots.list() : []),
    unsettled: runtime.unsettledBotSessions,
    store: runtime.lookAround,
    hadConversation: async (bot) =>
      (await runtime.listChatSessionTabs(folderWorkspaceKey(bot.folderWorkspaceId))).length > 0,
    sessions: runtimeBotAutomationSessions(runtime),
    promptOf: async (bot, history) =>
      lookAroundPrompt({
        focus: botLookAround(bot).focus,
        history,
        scope: await readBotScope(runtime, bot, Date.now()),
        role: scopeRoleOf(bot)
      }),
    stillProposed: (botId, sessionId) => stillProposedBeside(runtime, botId, sessionId),
    stopTurn: botTurns.stop,
    turnRunning: botTurns.running,
    usageLimitOf: (sessionId) => runUsageLimitOf(runtime, sessionId),
    selectedAccount: (agent) =>
      selectedSavedAccount(agent, runtime.requireStore().getSettings().antigravityChatAuth),
    usageLimitContinues: async (sessionId) => {
      const host = await requireStructuredHost(runtime)
      const cut = await (await host.journalReads(sessionId)).usageLimitCut()
      return limitedLookContinuesInItsChat({
        running: botTurns.running(sessionId),
        stillLimited: cut !== null,
        continueScheduled:
          !!cut && host.usageLimitContinue.readState(sessionId, cut)?.state === 'scheduled'
      })
    },
    closeSupersededLooks: async (sessionIds) => {
      if (sessionIds.length > 0) {
        await closeSupersededLooks(await requireStructuredHost(runtime), sessionIds)
      }
    },
    watchTurns: async () => watchBotTurnEnds(await requireStructuredHost(runtime)),
    turnOff: async (bot) => {
      await runtime.bots.update(bot.id, { lookAround: { on: false } })
      writeInChat(
        bot.chatSessionId ?? undefined,
        lookAroundOffNoteBody({ botId: bot.id, count: LOOK_FAILURES_TO_TURN_OFF }),
        'look-around'
      )
    },
    power: systemBackgroundRunPower(),
    now: Date.now
  })
  runners.set(runtime, runner)
  return runner
}

/** A look its usage limit stopped finishes in the turn that continues it, whoever sends it.
 *  Watched once per runtime; a host that couldn't start yet is tried again on the next call. */
function watchContinuedLooksOnce(runtime: KnotportRuntimeService): void {
  if (continuedLookWatches.has(runtime)) {
    return
  }
  continuedLookWatches.add(runtime)
  void requireStructuredHost(runtime)
    .then((host) =>
      // The continued look is the newest, so the limited looks before it are superseded.
      watchContinuedLooks(host, runtime.lookAround, Date.now, (botId) => {
        void closeSupersededLooks(host, supersededLimitedLooks(runtime.lookAround.get(botId).runs))
      })
    )
    .catch((error: unknown) => {
      continuedLookWatches.delete(runtime)
      console.warn('[bots] could not watch continued looks', error)
    })
}

/** Looks, goals, Dream, usage-limit waits, item check-backs, pull request watches and what waits for the
 *  owner's attention ride the host's automation scheduler: its minute tick, while it runs. */
export function bindLookAroundToAutomations(
  service: Pick<AutomationService, 'onTick'>,
  runtime: KnotportRuntimeService
): void {
  // A new saved account lifts a look's wait for the limit another account hit: look now.
  onSavedAccountSelected(() => {
    void Promise.resolve()
      .then(() => runtimeLookAroundRunner(runtime).tick())
      .catch((error: unknown) => console.warn('[bots] look-around tick failed', error))
  })
  const hasEnabledBots = (): boolean => runtime.bots.enabled() && runtime.bots.list().length > 0
  // Deferred so a failure here, even building a runner, never stops the scheduler's own tick.
  service.onTick = () => {
    const enabled = hasEnabledBots()
    if (runners.has(runtime) || enabled) {
      void Promise.resolve()
        .then(() => runtimeLookAroundRunner(runtime).tick())
        .catch((error: unknown) => console.warn('[bots] look-around tick failed', error))
    }
    if (enabled) {
      void tickBotDream(runtime).catch(() => console.warn('[bots] Dream tick failed'))
      bindGoalsToAutomations(runtime)
    }
    // A usage-limit wait whose reset passed with no continue scheduled ends on this minute.
    void Promise.resolve()
      .then(() => runtime.botItems.usageLimitTick(Date.now()))
      .catch((error: unknown) => console.warn('[bots] usage-limit tick failed', error))
    tickAttention(runtime)
    // Items nothing will move hear from Knotport again; the ticker keeps its own quarter-hour pace.
    if (enabled) {
      void import('./bot-item-check-back-runtime')
        .then(({ tickBotItemCheckBacks }) => tickBotItemCheckBacks(runtime))
        .catch((error: unknown) => console.warn('[bots] item check-back tick failed', error))
      // Watched pull requests are read at their own pace: a merge, close or failed check wakes the bot.
      void import('./bot-pr-watch-runtime')
        .then(({ tickBotPrWatches }) => tickBotPrWatches(runtime))
        .catch((error: unknown) => console.warn('[bots] PR watch tick failed', error))
    }
  }
}
