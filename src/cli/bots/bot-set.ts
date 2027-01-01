// `knotport bot set`: who does a bot's longer work, for one bot or as this computer's default.
import {
  BOT_CODE_WORK_CHOICES,
  BOT_CODE_WORK_NAME,
  botCodeWork,
  type BotCodeWork
} from '../../shared/bots/bot-code-work'
import type { Bot } from '../../shared/bot-types'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot, type BotsListResult } from './bot'

const DEFAULT = 'default'

const invalid = (message: string): RuntimeClientError =>
  new RuntimeClientError('invalid_argument', message)

/** `default` is null: the bot follows its computer again. */
function readCodeWork(flags: HandlerContext['flags']): BotCodeWork | null {
  const value = getOptionalStringFlag(flags, 'code-work')
  const choice = BOT_CODE_WORK_CHOICES.find((entry) => entry === value)
  if (choice) {
    return choice
  }
  if (value === DEFAULT) {
    return null
  }
  throw invalid('Pass --code-work workers, self or default.')
}

const sentence = (whose: string, codeWork: BotCodeWork): string =>
  codeWork === 'workers'
    ? `${whose} longer work goes to worker agents ("${BOT_CODE_WORK_NAME}" is on).`
    : `${whose} longer work is done in the chat itself ("${BOT_CODE_WORK_NAME}" is off).`

async function callingBot(client: HandlerContext['client']): Promise<Bot> {
  const sessionId = readInjectedAgentSessionId()
  const { result } = await callBots<{ bots: { id: string; self?: boolean }[] }>(
    client,
    'bots.roster',
    { withoutChats: true, ...(sessionId ? { callerSessionId: sessionId } : {}) }
  )
  const self = result.bots.find((entry) => entry.self === true)
  if (!self) {
    throw invalid('Name the bot with --bot <name>, or pass --all-bots.')
  }
  return findBot(client, self.id)
}

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async ({ flags, client, json }) => {
    const codeWork = readCodeWork(flags)
    const selector = getOptionalStringFlag(flags, 'bot')
    if (flags.get('all-bots') === true) {
      if (selector) {
        throw invalid('Pass --bot <name> or --all-bots, not both.')
      }
      const botCodeWorkDefault = codeWork ?? 'workers'
      const reply = await callBots(client, 'settings.update', { botCodeWork: botCodeWorkDefault })
      printResult(
        { ...reply, result: { codeWorkDefault: botCodeWorkDefault } },
        json,
        (result) =>
          `This changes the default for bots without an explicit override: ${sentence('their', result.codeWorkDefault)}`
      )
      return
    }
    const bot = selector ? await findBot(client, selector) : await callingBot(client)
    const reply = await callBots<{ bot: Bot }>(client, 'bots.update', {
      botId: bot.id,
      updates: { codeWork }
    })
    // A changed bot comes back without its computer's default, which a listing carries.
    const host =
      codeWork === null
        ? (await callBots<BotsListResult>(client, 'bots.list')).result.bots.find(
            ({ id }) => id === bot.id
          )?.codeWorkDefault
        : undefined
    const now = botCodeWork(reply.result.bot, host ? { botCodeWork: host } : null)
    printResult(
      { ...reply, result: { botId: bot.id, codeWork: now, ownAnswer: codeWork !== null } },
      json,
      (result) => sentence(`${bot.name}'s`, result.codeWork)
    )
  }
}
