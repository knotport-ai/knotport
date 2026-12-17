import { rememberExplicitAgent } from './bot-explicit-agent'
// Switch Home Chat and future chats: the owner's Home moves in place to the bot's default agent and
// model, keeping its address, transcript, coordinator role, workers, waits and mail. A running turn
// finishes first; the switch commits behind it.
import type { Bot } from '../../shared/bot-types'
import { botLaunchSeedOptions } from '../../shared/bots/bot-launch'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { requestStructuredAgentSessionSwitch } from '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request'
import { requireStructuredHost } from './bot-structured-host'

/** The switch the bot's default asks of its Home: its agent, with the model and options picked for it. */
export function botHomeSwitchFields(bot: Pick<Bot, 'agent' | 'launch'>) {
  const options = botLaunchSeedOptions(bot.launch)
  return {
    agent: bot.agent,
    idleOnly: true as const,
    whenBusy: 'after-turn' as const,
    ...(options && Object.keys(options).length > 0 ? { options } : {})
  }
}

export async function switchBotHomeToDefault(
  runtime: KnotportRuntimeService,
  _chatHost: unknown,
  bot: Bot,
  sessionId: string | null
): Promise<void> {
  const host = sessionId ? await requireStructuredHost(runtime) : null
  const record = sessionId ? host?.deps.store.getRecord(sessionId) : null
  if (host && sessionId && record) {
    const fields = botHomeSwitchFields(bot)
    const switched = await requestStructuredAgentSessionSwitch(
      runtime,
      host,
      { callerKey: `bot:${bot.id}` },
      {
        ...fields,
        envelope: {
          sessionId,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: record.lease.runtimeFence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.switchProvider',
            sessionId,
            fields
          })
        }
      }
    )
    if (switched.ok) {
      rememberExplicitAgent(runtime, sessionId, fields.agent)
    }
    // A refusal names why (an unsettled turn, an agent not installed); the Home stays as it is.
    if (!switched.ok) {
      console.warn(`[bots] the Home Chat stays on its agent: ${switched.refusal.message}`, {
        botId: bot.id
      })
    }
  }
  await runtime.bots.update(bot.id, (saved) =>
    saved.homeSwitchOwed ? { homeSwitchOwed: null } : null
  )
}
