// `knotport bot fallbacks`: the agents a bot moves to, in order, when its primary cannot answer,
// each with its own model and effort; `set` replaces the list or clears it.
import { BOT_MAX_FALLBACKS } from '../../shared/bots/bot-record-schemas'
import { botFallbacks } from '../../shared/bots/bot-model-chain'
import type { BotAgentSetup } from '../../shared/bots/bot-agent-setup'
import type { Bot } from '../../shared/bot-types'
import { getRepeatedStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { applyBotAgentSetupEdit, getBotAgentSetupEdit } from '../automations/automation-bot-create'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

const FALLBACK_KEYS = new Set(['model', 'effort'])

/** "codex · gpt-6.3 · effort high": the agent, then what was picked for it. */
export function formatBotSetup(setup: BotAgentSetup): string {
  const options = Object.entries(setup.launch?.options ?? {}).map(
    ([key, value]) => `${key} ${value}`
  )
  return [setup.agent, setup.launch?.model, ...options].filter(Boolean).join(' · ')
}

/** The bot's chain as the CLI shows it. */
export function botFallbackChain(bot: Pick<Bot, 'agent' | 'launch' | 'fallbacks'>) {
  const primary: BotAgentSetup = bot.launch
    ? { agent: bot.agent, launch: bot.launch }
    : { agent: bot.agent }
  return { primary, fallbacks: botFallbacks(bot) }
}

function formatChain(chain: ReturnType<typeof botFallbackChain>): string {
  const lines = [`Primary: ${formatBotSetup(chain.primary)}`]
  if (chain.fallbacks.length === 0) {
    lines.push('Fallbacks: none; on a limit it moves to any ready, signed-in agent.')
  }
  chain.fallbacks.forEach((setup, index) => lines.push(`#${index + 1} ${formatBotSetup(setup)}`))
  return lines.join('\n')
}

/** `<agent>[,model=<id>][,effort=<level>]`, read as `--agent`, `--model` and `--effort` are. */
export function parseBotFallbackFlag(value: string): BotAgentSetup {
  const [agent = '', ...parts] = value.split(',').map((part) => part.trim())
  const choices = new Map<string, string>()
  for (const part of parts) {
    const [key = '', ...rest] = part.split('=')
    const choice = rest.join('=').trim()
    if (!FALLBACK_KEYS.has(key.trim()) || !choice || choices.has(key.trim())) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Write each --fallback as <agent>[,model=<id>][,effort=<level>]; "${part}" is not one of those.`
      )
    }
    choices.set(key.trim(), choice)
  }
  const edit = getBotAgentSetupEdit(
    new Map<string, string | boolean>([
      ['agent', agent],
      ...[...choices].map(([key, choice]): [string, string] => [key, choice])
    ])
  )
  if (!edit || edit.kind !== 'set' || !edit.agent) {
    throw new RuntimeClientError('invalid_argument', 'Each --fallback starts with its agent.')
  }
  const setup = applyBotAgentSetupEdit({ agent: edit.agent }, edit)
  return setup ?? { agent: edit.agent }
}

export const BOT_FALLBACK_HANDLERS: Record<string, CommandHandler> = {
  'bot fallbacks': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const chain = botFallbackChain(bot)
    if (json) {
      console.log(JSON.stringify({ botId: bot.id, ...chain }, null, 2))
      return
    }
    console.log(formatChain(chain))
  },
  'bot fallbacks set': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const clear = flags.get('clear') === true
    const fallbacks = getRepeatedStringFlag(flags, 'fallback').map(parseBotFallbackFlag)
    if (clear === fallbacks.length > 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass one or more --fallback in order, or --clear, not both.'
      )
    }
    if (fallbacks.length > BOT_MAX_FALLBACKS) {
      throw new RuntimeClientError(
        'invalid_argument',
        `A bot keeps at most ${BOT_MAX_FALLBACKS} fallbacks.`
      )
    }
    const response = await callBots<{ bot: Bot }>(client, 'bots.update', {
      botId: bot.id,
      updates: { fallbacks: clear ? null : fallbacks }
    })
    printResult({ ...response, result: botFallbackChain(response.result.bot) }, json, formatChain)
  }
}
