// Whether one bot (or anything acting for one) may mail another: the rules Knotport applies at the
// receiving bot, whatever address named it. Each refusal is one sentence that says what to do instead.
// Monotonic privilege attenuation ensures a restricted, confined, or tainted bot can never escalate by
// handing work off to a higher-privilege bot.
import type {
  AgentChatPermissionChoice,
  AgentChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot } from '../../shared/bot-types'
import { botAddressArgument, botOfAddress, botSendTarget } from '../../shared/bot-roster'
import type { CachedPairedBotRoster } from './paired-bot-rosters'

/** Strict privilege ordering from least to most access. */
export const PRIVILEGE_LEVELS = [
  'confined',
  'read-only',
  'ask',
  'accept-edits',
  'auto',
  'full-access'
] as const
export type PrivilegeLevel = (typeof PRIVILEGE_LEVELS)[number]

/** Monotonic privilege ceiling carried across bot handoffs, workers, and tainted runs. */
export type CallerPrivilegeCeiling = {
  level: PrivilegeLevel
  confined?: boolean
  tainted?: boolean
  taintReasons?: readonly string[]
}

export function privilegeRank(level: PrivilegeLevel): number {
  return PRIVILEGE_LEVELS.indexOf(level)
}

export function minPrivilegeLevel(a: PrivilegeLevel, b: PrivilegeLevel): PrivilegeLevel {
  return privilegeRank(a) <= privilegeRank(b) ? a : b
}

export function privilegeLevelFromPermissionMode(
  mode: AgentChatPermissionChoice | PrivilegeLevel | null | undefined,
  options?: { confined?: boolean; readOnly?: boolean }
): PrivilegeLevel {
  if (options?.confined || mode === 'confined') {
    return 'confined'
  }
  if (options?.readOnly || mode === 'read-only') {
    return 'read-only'
  }
  if (mode === 'ask' || mode === 'accept-edits' || mode === 'auto' || mode === 'full-access') {
    return mode
  }
  // Fail closed for 'own' / unknown choices.
  return 'ask'
}

export function permissionModeFromPrivilegeLevel(level: PrivilegeLevel): AgentChatPermissionMode {
  if (level === 'confined' || level === 'read-only' || level === 'ask') {
    return 'ask'
  }
  return level
}

/** Computes `min(callerCeiling, receiverConfiguredPermission)` while preserving confined/tainted flags. */
export function resolveEffectivePrivilegeCeiling(
  callerCeiling: CallerPrivilegeCeiling | null | undefined,
  receiverConfiguredPermission: PrivilegeLevel
): CallerPrivilegeCeiling {
  if (!callerCeiling) {
    return { level: receiverConfiguredPermission }
  }
  const confined = Boolean(
    callerCeiling.confined ||
    callerCeiling.level === 'confined' ||
    receiverConfiguredPermission === 'confined'
  )
  const level = confined
    ? 'confined'
    : minPrivilegeLevel(callerCeiling.level, receiverConfiguredPermission)
  const tainted = Boolean(callerCeiling.tainted || confined)
  return {
    level,
    ...(confined ? { confined: true } : {}),
    ...(tainted ? { tainted: true } : {}),
    ...(callerCeiling.taintReasons?.length ? { taintReasons: [...callerCeiling.taintReasons] } : {})
  }
}

/** A bot takes these kinds of mail from outside itself; status is information, with no job in it. */
export const BOT_REQUEST_PURPOSES = ['status', 'handoff', 'question'] as const
export type BotRequestPurpose = (typeof BOT_REQUEST_PURPOSES)[number]

/** Status informs: nothing comes back, so Knotport never waits on it or tells its sender how it ended. */
export function awaitsAnswer(purpose: BotRequestPurpose): boolean {
  return purpose !== 'status'
}

export type BotRequestRefusal = { code: BotRequestRefusalCode; message: string }
export type BotRequestRefusalCode =
  | 'bots_disabled'
  | 'bot_not_found'
  | 'bot_chat_not_found'
  | 'bot_paused'
  | 'bot_self'
  | 'bot_request_type'
  | 'bot_request_worker'
  | 'bot_privilege_escalation'

type TargetBot = Pick<Bot, 'id' | 'name' | 'paused'>

export function isBotRequestPurpose(type: string | undefined): type is BotRequestPurpose {
  return BOT_REQUEST_PURPOSES.some((purpose) => purpose === type)
}

/** Why an address names no one here, listing who is. Given `paired`, a send's miss also names the
 *  paired computers last read to have that name, with the `--on` that reaches each. */
export function botNotFound(
  name: string,
  bots: readonly Pick<Bot, 'name'>[],
  paired?: readonly CachedPairedBotRoster[]
): BotRequestRefusal {
  const elsewhere = paired ? pairedSendsTo(name, paired) : null
  if (elsewhere) {
    return { code: 'bot_not_found', message: elsewhere }
  }
  const here =
    bots.length === 0
      ? `There is no bot named ${name} and no other bot on this computer, so do the work yourself or tell the asker who could.`
      : `There is no bot named ${name} on this computer (its bots: ${bots.map((bot) => botAddressArgument(bot.name)).join(', ')}), so pick one of those or do the work yourself.`
  return {
    code: 'bot_not_found',
    message: paired ? `${here} One on a paired computer needs --on <computer> before --to.` : here
  }
}

// Read from the cache only: a send never waits on a paired computer to refuse.
function pairedSendsTo(name: string, paired: readonly CachedPairedBotRoster[]): string | null {
  const matches = paired.flatMap(({ server, bots }) => {
    const match = botOfAddress(bots, name)
    return match ? [{ name: match.name, server }] : []
  })
  if (matches.length === 0) {
    return null
  }
  const sends = matches.map(
    (match) =>
      `${match.name} is on ${match.server.name}: use ${botSendTarget(botAddressArgument(match.name), match.server)}`
  )
  return `There is no bot named ${name} on this computer. ${sends.join('; ')}.`
}

export const BOT_REQUEST_TYPE_REFUSAL: BotRequestRefusal = {
  code: 'bot_request_type',
  message:
    'A bot takes --type question (it answers you), --type handoff (it takes over the job) or --type status (information with no job; a bot here records it on your item instead of waking the other bot, and refused while the other bot waits on your answer), so send it again as one of those. To answer a bot, reply to its message: knotport orchestration reply --id <msg>.'
}

export const BOT_REQUEST_WORKER_HANDOFF_REFUSAL: BotRequestRefusal = {
  code: 'bot_request_worker',
  message:
    'Giving the job away is the call of the bot that started you, so report to it, or send --type question or --type status if you only need an answer or want to inform.'
}

export const BOT_REQUEST_GROUP_WORKER_REFUSAL: BotRequestRefusal = {
  code: 'bot_request_worker',
  message: "A group's bots talk in the group's own chats, so report to the bot that started you."
}

export type BotRequestCheck = {
  enabled: boolean
  target: TargetBot
  /** The bot the sender acts for; null for the owner's own agents. */
  senderBotId: string | null
  /** Whether the mail names a chat other than the sending one: a bot's other chats are other agents. */
  toOtherChat: boolean
  type: string | undefined
  /** Sent by a worker that bot started, acting for it. */
  fromWorker?: boolean
  /** Sender's effective privilege ceiling (including confined/tainted flags). */
  callerCeiling?: CallerPrivilegeCeiling
  /** Receiver's configured privilege level. */
  targetPermission?: PrivilegeLevel
  /** True when the receiving turn will start in a new attenuated chat honoring callerCeiling. */
  canAttenuate?: boolean
}

/** Every rule but the duplicate send, which the database checks as it stores. */
export function botRequestRefusal(check: BotRequestCheck): BotRequestRefusal | null {
  const { target } = check
  if (!check.enabled) {
    return {
      code: 'bots_disabled',
      message: 'Bots are off on this computer, so do the work yourself.'
    }
  }
  if (check.senderBotId === target.id && !check.toOtherChat) {
    return check.fromWorker
      ? {
          code: 'bot_self',
          message: "That's the chat that started you, so report to it as usual."
        }
      : {
          code: 'bot_self',
          message:
            'You are already in that chat; nothing was sent. Do the work here, or send it to another of your chats with --chat <id> (`knotport bot chats` lists them) or --chat new.'
        }
  }
  if (target.paused) {
    return {
      code: 'bot_paused',
      message: `${target.name} is paused, so do the work yourself or tell the asker to try again once its owner unpauses it.`
    }
  }
  if (!isBotRequestPurpose(check.type)) {
    return BOT_REQUEST_TYPE_REFUSAL
  }
  if (check.fromWorker && check.type === 'handoff') {
    return BOT_REQUEST_WORKER_HANDOFF_REFUSAL
  }
  if (check.callerCeiling && check.targetPermission && !check.canAttenuate) {
    const caller = check.callerCeiling
    if (caller.confined && check.type !== 'status') {
      return {
        code: 'bot_privilege_escalation',
        message: `Refused ${check.type} to ${target.name}: a confined or non-owner session cannot escalate into an unconfined bot chat. Use --chat new so ${target.name} stays confined.`
      }
    }
    if (
      (check.type === 'handoff' || caller.tainted) &&
      privilegeRank(caller.level) < privilegeRank(check.targetPermission)
    ) {
      return {
        code: 'bot_privilege_escalation',
        message: `Refused ${check.type} to ${target.name} (${check.targetPermission}): sender privilege ceiling is ${caller.level}. Use --chat new so ${target.name} runs attenuated at ${caller.level}.`
      }
    }
  }
  return null
}
