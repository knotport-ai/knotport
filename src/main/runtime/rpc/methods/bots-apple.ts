import {
  APPLE_SOURCES,
  appleReady,
  appleSourceOf,
  BotAppleOperation,
  AppleStatusSchema,
  appleResult
} from '../../../../shared/bots/apple-events'
import type { Bot } from '../../../../shared/bot-types'
import type { BotConnectorService } from '../../../../shared/bots/bot-connectors-view'
import { appleRoute } from '../../../apple-events/apple-route'
import { botOfToken } from '../../../bots/bot-of-caller'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { refuseBotGroupRoomCard } from '../../../bots/bot-group-session-access'
import { sessionCapabilityTokens } from '../../../security/session-capability-token'
import { isSessionTainted } from '../../../security/taint-policy'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { readBotTurn } from './orchestration/messaging/bot-turn-read'

const refusal = () =>
  new InvalidArgumentError('Use a private owner chat in Knotport on a Mac with macOS 14 or later.')

export async function appleCaller(ctx: RpcContext, sessionId: string) {
  const { runtime, agentPrincipal: principal, caller } = ctx
  const route = appleRoute(runtime)
  if (
    !route ||
    !principal ||
    !ctx.agentBrokerChannel ||
    caller?.kind !== 'agent-session' ||
    caller.actsFor !== 'owner' ||
    caller.tainted ||
    caller.principalKind !== 'bot' ||
    principal.principalKind !== 'bot' ||
    principal.sessionToolsOnly ||
    principal.actsFor !== 'owner' ||
    principal.tainted ||
    principal.sessionId !== sessionId ||
    principal.botId !== caller.botId ||
    caller.sessionId !== sessionId ||
    ctx.pairedDeviceId
  ) {
    throw refusal()
  }
  refuseBotGroupRoomCard(sessionId)
  const current = () => {
    const token = botOfToken(runtime, undefined, ctx.pairedDeviceId, undefined, ctx)
    if (
      token.kind !== 'bot' ||
      token.bot.paused ||
      token.bot.shares?.length ||
      token.bot.shareViewer ||
      sessionCapabilityTokens.expiredOrRevoked(principal) ||
      isSessionTainted(sessionId) ||
      !getStructuredAgentSessionHost()?.agentRunning(sessionId) ||
      botOfSession(runtime.bots, sessionId)?.id !== token.bot.id ||
      runtime.lookAround.botOfLook(sessionId) ||
      appleRoute(runtime) !== route ||
      ctx.signal?.aborted
    ) {
      throw refusal()
    }
    return token.bot
  }
  const bot = current()
  const read = async () => {
    const { turn, conversation, triggeredBy } = await readBotTurn(
      runtime,
      runtime.getOrchestrationDb(),
      sessionId
    )
    const page = await getStructuredAgentSessionHost()?.reads.agentReadPage(sessionId, 1)
    if (
      page?.state !== 'working' ||
      conversation ||
      triggeredBy ||
      !turn.typedByOwner ||
      turn.typedByAnother ||
      !turn.turnItemId ||
      !turn.rootItemId
    ) {
      throw refusal()
    }
    current()
    return turn.turnItemId
  }
  const turn = await read()
  const validate = async () => {
    if ((await read()) !== turn) {
      throw refusal()
    }
  }
  return { bot, run: route, validate }
}

export const BOT_APPLE_METHOD = defineMethod({
  name: 'bots.apple.perform',
  permission: 'workspace',
  share: 'not-shared',
  params: BotAppleOperation,
  handler: async ({ callerSessionId, operation }, ctx) => {
    const { bot, run, validate } = await appleCaller(ctx, callerSessionId)
    const result = await run(
      { botId: bot.id, botName: bot.name, source: appleSourceOf(operation), operation },
      validate
    )
    await validate()
    return appleResult(operation, result)
  }
})

export async function appleServices(
  ctx: RpcContext,
  sessionId: string,
  bot: Bot
): Promise<BotConnectorService[]> {
  if (!appleRoute(ctx.runtime)) {
    return []
  }
  try {
    const { run, validate } = await appleCaller(ctx, sessionId)
    const services = await Promise.allSettled(
      APPLE_SOURCES.map(async (source): Promise<BotConnectorService | null> => {
        const status = await run({ botId: bot.id, botName: bot.name, source }, validate)
        const state = AppleStatusSchema.parse(status)
        if (state.authorization === 'unsupported') {
          return null
        }
        return {
          source,
          tool: 'knotport bot connectors --apple',
          actsAs: 'bot',
          signedIn: appleReady(state),
          wakes: false,
          ...(!appleReady(state) ? { gap: `Run knotport bot connectors --offer ${source}.` } : {})
        }
      })
    )
    return services.flatMap((service) =>
      service.status === 'fulfilled' && service.value ? [service.value] : []
    )
  } catch {
    return []
  }
}
