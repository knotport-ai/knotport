// Whether a bot's run may use the Google accounts on its host: on for every bot until its owner turns it
// off for one, but off to start with for a bot others can ask. It acts as the owner like gh and knotport
// linear: chats follow the bot's Who can ask, and automation runs use it for their own job (an
// email-triggered one included). An event's run acts for the automation's creator; what the event says
// is content, marked so on any request it sends on.
import type { Bot } from '../../shared/bot-types'
import {
  botGoogleConnectState,
  type GoogleBotConnectState
} from '../../shared/google/google-bot-connect-state'
import { botGoogleOn } from '../context-adapters/connector-grants'
import { grantsOfBot } from '../context-adapters/connector-policy-store'
import { resolveGoogleConnect } from '../google/google-connect-slot'
import {
  BOT_TOKEN_ENDED,
  BOT_TOKEN_UNAUTHORIZED,
  botOfToken,
  type BotTokenCallerContext
} from './bot-of-caller'

/** Null when the bot may use Google; else the one sentence to act on. A non-bot caller is the owner. */
export function botGoogleRefusal(bot: Bot | null): string | null {
  if (!bot || botGoogleOn(grantsOfBot(bot), bot.id)) {
    return null
  }
  return `Google is off for ${bot.name}. Run \`knotport bot connectors --offer google\` to ask your owner.`
}

/** Null when the calling run may use Google; else why not. The run is named by its capability or bot token. */
export function readGoogleRefusal(
  runtime: Parameters<typeof botOfToken>[0],
  botToken: string | undefined,
  pairedDeviceId: string | undefined,
  callerContext?: BotTokenCallerContext
): string | null {
  const caller = botOfToken(runtime, botToken, pairedDeviceId, undefined, callerContext)
  if (caller.kind === 'unauthorized') {
    return BOT_TOKEN_UNAUTHORIZED
  }
  return caller.kind === 'ended'
    ? BOT_TOKEN_ENDED
    : botGoogleRefusal(caller.kind === 'bot' ? caller.bot : null)
}

/** Owner-only changes to this host's Google setup are refused from a bot's chat and agents' CLI. */
export const GOOGLE_OWNER_ONLY =
  'Only your owner can change Google on this computer; ask them in Knotport.'

/** This host's Google, read for one bot: only the accounts it may use. A host without Google has no app. */
export async function hostGoogleBotState(
  bot: Pick<Bot, 'google' | 'googleAccounts'>
): Promise<GoogleBotConnectState> {
  const connect = await resolveGoogleConnect()
  const { allowed, host } = botGoogleConnectState(bot, {
    client: (await connect?.client()) ?? null,
    accounts: (await connect?.accounts()) ?? []
  })
  return { allowed, host }
}
