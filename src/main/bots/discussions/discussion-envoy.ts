// Talks to the confined session that writes one bot's side of a discussion.
import type { Bot } from '../../../shared/bot-types'
import { executeBotTurnWithFailover } from '../bot-turn-failover'
import { sharedTurnModelPlan } from '../shared-groups/non-owner-confinement-enforcement'
import { withoutFileMentions } from './discussion-file-mentions'
import type { DiscussionRun } from './discussion-ports'

/** Prompts the envoy, keeping one session through the run. An agent the run fails over to starts its own
 *  session, so it gets the whole turn so far; the one already talking gets only what is new. */
export function createEnvoy(
  run: DiscussionRun,
  opening: string
): (note?: string) => Promise<string> {
  const { bot, claimed, context, deps, policy, sessionId } = run
  const signal = run.active.controller.signal
  const said = [opening]
  const heard = new Map<string, number>()
  return async (note) => {
    if (note !== undefined) {
      said.push(note)
    }
    const { result } = await executeBotTurnWithFailover({
      bot,
      plan: sharedTurnModelPlan(bot, policy, claimed.conversation_id, deps.resolveModelPolicy),
      signal,
      resolveFailoverProvider: deps.resolveFailoverProvider,
      turnPolicy: policy,
      onSwitched: ({ fromAgent, toAgent, notice, cause }) =>
        deps.onProviderSwitched?.({
          botId: claimed.bot_id,
          fromAgent,
          toAgent,
          notice,
          cause,
          conversationId: claimed.conversation_id,
          conversationKind: context.kind,
          conversationTitle: context.title
        }),
      executeTurn: async (effectiveBot: Bot) => {
        const from = heard.get(effectiveBot.agent) ?? 0
        const outcome = await deps.executeTurn({
          bot: effectiveBot,
          sessionId,
          conversationId: claimed.conversation_id,
          conversationKind: context.kind,
          conversationTitle: context.title,
          runId: claimed.run_id,
          triggerMessageId: claimed.trigger_message_id,
          threadId: run.discussion.thread_id,
          prompt: withoutFileMentions(said.slice(from).join('\n\n')),
          policy,
          joinedIn: false,
          memoryScope: null,
          signal,
          callbacks: run.callbacks
        })
        heard.set(effectiveBot.agent, said.length)
        return outcome
      }
    })
    return result.replyText
  }
}
