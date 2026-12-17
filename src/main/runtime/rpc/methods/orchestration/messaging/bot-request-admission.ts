import { isDeepStrictEqual } from 'node:util'
import { agentChatPermissionModes } from '../../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import {
  isKnotportSessionId,
  parseKnotportSessionAddress
} from '../../../../../../shared/agent-session/identity/knotport-session-address'
import {
  BOT_REQUEST_TYPE_REFUSAL,
  botNotFound,
  botRequestRefusal,
  isBotRequestPurpose
} from '../../../../../bots/bot-request-policy'
import type { Bot } from '../../../../../../shared/bot-types'
import { getStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isOrdinaryOwnerHome } from '../../../../../security/ordinary-owner-authority'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import { refuse, toOtherChat, type ActingSender, type ReceivingBot } from './bot-recipient'
import { localChat, resolveSenderPrivilegeCeiling } from './bot-request-ceiling'

export function prepareBotRequestAdmission(args: {
  runtime: KnotportRuntimeService
  receiving: ReceivingBot
  acting: ActingSender
  type: string | undefined
  destination: string | null
  proposed?: Bot
}) {
  const { runtime, receiving, acting, type, destination, proposed } = args
  function check(created?: string) {
    const bots = runtime.bots.list()
    const bot = bots.find((entry) => entry.id === receiving.bot.id)
    if (!bot) {
      return refuse(botNotFound(receiving.bot.name, bots))
    }
    const chat = created ? parseKnotportSessionAddress(created) : destination
    const record = chat ? getStructuredAgentSessionHost()?.deps.store.getRecord?.(chat) : null
    const local =
      receiving.newChat && !created
        ? isOrdinaryOwnerHome(proposed ?? bot)
        : chat && localChat(runtime, chat, bot)
    const effectiveCeiling =
      resolveSenderPrivilegeCeiling(runtime, acting) ??
      (local ? undefined : { level: 'ask' as const })
    const provider = receiving.newChat && !created ? (proposed ?? bot).agent : record?.provider
    const refusal = botRequestRefusal({
      enabled: runtime.bots.enabled(),
      target: bot,
      senderBotId: acting.bot?.id ?? null,
      toOtherChat: toOtherChat(
        chat && isKnotportSessionId(chat) ? { ...receiving, chat } : receiving,
        acting.sessionId
      ),
      type,
      fromWorker: acting.worker !== undefined,
      callerCeiling: effectiveCeiling,
      canAttenuate:
        !effectiveCeiling ||
        (!!provider &&
          agentChatPermissionModes(provider)?.modes.includes('ask') &&
          (receiving.newChat || (!effectiveCeiling.tainted && !effectiveCeiling.confined)))
    })
    if (refusal || !isBotRequestPurpose(type)) {
      return refuse(refusal ?? BOT_REQUEST_TYPE_REFUSAL)
    }
    return { bot, purpose: type, effectiveCeiling, fence: record?.lease.runtimeFence }
  }
  const admission = check()
  return {
    ...admission,
    recheck(created?: string) {
      const current = check(created)
      if (
        (!created && current.fence !== admission.fence) ||
        !isDeepStrictEqual(current.effectiveCeiling, admission.effectiveCeiling)
      ) {
        refuse({
          code: 'bot_privilege_escalation',
          message: 'Chat authority changed before delivery.'
        })
      }
    }
  }
}
