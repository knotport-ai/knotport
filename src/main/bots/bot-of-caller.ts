import type { Bot } from '../../shared/bot-types'
import {
  isAgentRpcCaller,
  type RpcCallerIdentity
} from '../runtime/rpc/callers/rpc-caller-identity'
import {
  isSessionCapabilityToken,
  UNAUTHORIZED_AGENT_CALLER_CODE,
  verifySessionCapabilityToken,
  type SessionCapabilityTokenPayload
} from '../security/session-capability-token'
import type { BotController } from './bot-controller'
import type { BotLookAroundStore } from './bot-look-around-store'
import { botOfSession } from './bot-session-tabs'
import { botToolRelay, type BotToolRelay } from './tool-relay/bot-tool-relay'

export type BotCallerRuntime = {
  bots: Pick<BotController, 'enabled' | 'list'>
  lookAround: Pick<BotLookAroundStore, 'botOfLook'>
}

/**
 * The bot a command came from: its chat or one of its Look around runs; null for the owner's own
 * terminal or agent. A session id names a chat only on its own host, so a paired client's names none.
 */
export function botOfCaller(
  runtime: BotCallerRuntime,
  callerSessionId: string | undefined,
  pairedDeviceId: string | undefined
): Bot | null {
  if (!callerSessionId || pairedDeviceId !== undefined || !runtime.bots.enabled()) {
    return null
  }
  const bot = botOfSession(runtime.bots, callerSessionId)
  if (bot) {
    return bot
  }
  const lookBotId = runtime.lookAround.botOfLook(callerSessionId)
  return lookBotId ? (runtime.bots.list().find((entry) => entry.id === lookBotId) ?? null) : null
}

/** A token that names no bot now: its bot was deleted, or Knotport restarted since its run started. */
export const BOT_TOKEN_ENDED =
  'This bot run’s Knotport token has ended. Start a new chat with the bot.'

export const BOT_TOKEN_UNAUTHORIZED = `${UNAUTHORIZED_AGENT_CALLER_CODE}: Missing, invalid, or revoked agent session capability token.`

export type BotTokenCaller =
  | { kind: 'owner' }
  | { kind: 'bot'; bot: Bot; principal?: SessionCapabilityTokenPayload }
  | { kind: 'ended' }
  | { kind: 'unauthorized'; reason: string }

export type BotTokenCallerContext = {
  caller?: RpcCallerIdentity
  agentPrincipal?: SessionCapabilityTokenPayload
  agentBrokerChannel?: boolean
  /** When true, any agent RPC caller without a valid capability token fails closed. */
  requireTokenForAgentCaller?: boolean
}

/**
 * Resolves the caller from transport-authenticated session capability principal or token.
 * On the agent RPC broker channel (or any enforced agent context), a missing or invalid token
 * fails closed (`unauthorized`) instead of falling back to `{ kind: 'owner' }`.
 */
export function botOfToken(
  runtime: { bots: Pick<BotController, 'enabled' | 'list'> },
  botToken: string | undefined,
  pairedDeviceId: string | undefined,
  relay: Pick<BotToolRelay, 'botOf'> = botToolRelay,
  callerContext?: BotTokenCallerContext
): BotTokenCaller {
  if (callerContext?.agentPrincipal) {
    if (pairedDeviceId !== undefined) {
      return { kind: 'unauthorized', reason: 'paired_agent_mismatch' }
    }
    const principal = callerContext.agentPrincipal
    if (botToken) {
      if (isSessionCapabilityToken(botToken)) {
        const verified = verifySessionCapabilityToken(botToken)
        if (!verified.ok) {
          return { kind: 'unauthorized', reason: verified.reason }
        }
        if (verified.payload.botId !== principal.botId) {
          return { kind: 'unauthorized', reason: 'principal_mismatch' }
        }
      } else {
        const relayBotId = runtime.bots.enabled() ? relay.botOf(botToken) : null
        if (relayBotId !== null && relayBotId !== principal.botId) {
          return { kind: 'unauthorized', reason: 'principal_mismatch' }
        }
      }
    }
    const bot = runtime.bots.enabled()
      ? runtime.bots.list().find((entry) => entry.id === principal.botId)
      : undefined
    return bot ? { kind: 'bot', bot, principal } : { kind: 'ended' }
  }

  if (isSessionCapabilityToken(botToken)) {
    if (pairedDeviceId !== undefined) {
      return { kind: 'unauthorized', reason: 'paired_agent_mismatch' }
    }
    const verified = verifySessionCapabilityToken(botToken)
    if (!verified.ok) {
      return { kind: 'unauthorized', reason: verified.reason }
    }
    const bot = runtime.bots.enabled()
      ? runtime.bots.list().find((entry) => entry.id === verified.payload.botId)
      : undefined
    return bot ? { kind: 'bot', bot, principal: verified.payload } : { kind: 'ended' }
  }

  if (!botToken) {
    if (
      callerContext?.agentBrokerChannel === true ||
      callerContext?.caller?.kind === 'agent-session' ||
      (callerContext?.requireTokenForAgentCaller === true && isAgentRpcCaller(callerContext.caller))
    ) {
      return { kind: 'unauthorized', reason: 'missing_capability_token' }
    }
    return { kind: 'owner' }
  }

  if (pairedDeviceId !== undefined) {
    return { kind: 'owner' }
  }
  const botId = runtime.bots.enabled() ? relay.botOf(botToken) : null
  const bot = botId ? runtime.bots.list().find((entry) => entry.id === botId) : undefined
  return bot ? { kind: 'bot', bot } : { kind: 'ended' }
}
