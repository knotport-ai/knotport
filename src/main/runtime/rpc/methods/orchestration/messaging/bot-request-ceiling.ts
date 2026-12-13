import { actsForOwner } from '../../../../../../shared/bots/bot-acts-for'
import type { Bot } from '../../../../../../shared/bot-types'
import {
  BOT_REQUEST_TYPE_REFUSAL,
  botNotFound,
  botRequestRefusal,
  isBotRequestPurpose,
  privilegeLevelFromPermissionMode,
  resolveEffectivePrivilegeCeiling,
  type BotRequestPurpose,
  type CallerPrivilegeCeiling,
  type PrivilegeLevel
} from '../../../../../bots/bot-request-policy'
import { requestAskersOf } from '../../../../../bots/bot-request-askers-of'
import { resolveBotSessionPermissionMode } from '../../../../../bots/bot-session-permission-mode'
import { getSessionTaintState } from '../../../../../security/taint-policy'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import { refuse, toOtherChat, type ActingSender, type ReceivingBot } from './bot-recipient'

export function resolveBotPrivilegeLevel(
  runtime: KnotportRuntimeService,
  bot: {
    agent: Parameters<typeof resolveBotSessionPermissionMode>[0]
    permissionMode?: Parameters<typeof resolveBotSessionPermissionMode>[1]
  }
): PrivilegeLevel {
  const settings = runtime.requireStore?.()?.getSettings?.() ?? null
  const mode = resolveBotSessionPermissionMode(bot.agent, bot.permissionMode, { settings })
  return privilegeLevelFromPermissionMode(mode ?? bot.permissionMode)
}

export function resolveSenderPrivilegeCeiling(
  runtime: KnotportRuntimeService,
  acting: ActingSender
): CallerPrivilegeCeiling | undefined {
  const confinedPolicy = acting.sessionId
    ? runtime.getSessionConfinementPolicy?.(acting.sessionId)
    : null
  const askers = requestAskersOf(acting.turn)
  const nonOwner = askers.length > 0 && !actsForOwner(askers)
  const taintState = acting.sessionId ? getSessionTaintState(acting.sessionId) : null
  const confined = Boolean(confinedPolicy?.confined || nonOwner)
  const tainted = Boolean(taintState?.tainted || confined)
  if (!acting.bot && !confined && !tainted) {
    return undefined
  }
  const level: PrivilegeLevel = confined
    ? 'confined'
    : acting.bot
      ? resolveBotPrivilegeLevel(runtime, acting.bot)
      : 'ask'
  return {
    level,
    ...(confined ? { confined: true } : {}),
    ...(tainted ? { tainted: true } : {}),
    ...(taintState?.reasons.length ? { taintReasons: taintState.reasons } : {})
  }
}

export function checkBotRequestAdmission(args: {
  runtime: KnotportRuntimeService
  receiving: ReceivingBot
  acting: ActingSender
  type: string | undefined
  callerCeiling: CallerPrivilegeCeiling | undefined
}): {
  bot: Bot
  purpose: BotRequestPurpose
  effectiveCeiling: CallerPrivilegeCeiling | undefined
} {
  const { runtime, receiving, acting, type, callerCeiling } = args
  const bot = runtime.bots.list().find((entry) => entry.id === receiving.bot.id)
  const targetPermission = bot ? resolveBotPrivilegeLevel(runtime, bot) : undefined
  const refusal = bot
    ? botRequestRefusal({
        enabled: runtime.bots.enabled(),
        target: bot,
        senderBotId: acting.bot?.id ?? null,
        toOtherChat: toOtherChat(receiving, acting.sessionId),
        type,
        fromWorker: acting.worker !== undefined,
        ...(callerCeiling ? { callerCeiling } : {}),
        ...(targetPermission ? { targetPermission } : {}),
        canAttenuate: Boolean(receiving.newChat)
      })
    : botNotFound(receiving.bot.name, runtime.bots.list())
  if (refusal || !bot || !isBotRequestPurpose(type)) {
    return refuse(refusal ?? BOT_REQUEST_TYPE_REFUSAL)
  }
  return {
    bot,
    purpose: type,
    effectiveCeiling:
      callerCeiling && targetPermission
        ? resolveEffectivePrivilegeCeiling(callerCeiling, targetPermission)
        : undefined
  }
}
