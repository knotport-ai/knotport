// `knotport bot discuss`: open a bounded discussion between the calling Bot and another person's Bot.
import type { DelegationView } from '../../shared/conversations/delegation-wire'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { callBots } from './bot'

export const BOT_DISCUSS_HANDLERS: Record<string, CommandHandler> = {
  'bot discuss': async ({ flags, client, json, cwd }) => {
    const toBotId = getRequiredStringFlag(flags, 'to')
    const topic = getRequiredStringFlag(flags, 'topic')
    const brief = await readTextOrFileFlag(flags, cwd, 'brief', false)
    const maxTurns = getOptionalPositiveIntegerFlag(flags, 'max-turns')
    const conversationId = getOptionalStringFlag(flags, 'conversation')
    const owner = getOptionalStringFlag(flags, 'owner')
    const fromBotId = getOptionalStringFlag(flags, 'from-bot')
    const callerBotId = process.env.KNOTPORT_BOT_ID?.trim() || undefined
    const result = await callBots<{ delegation: DelegationView }>(client, 'bots.discuss', {
      ...callerChat(),
      ...(callerBotId ? { callerBotId } : {}),
      ...(cwd ? { callerCwd: cwd } : {}),
      ...(fromBotId ? { fromBotId } : {}),
      ...(conversationId ? { conversationId } : {}),
      toBotId,
      ...(owner ? { owner } : {}),
      topic,
      ...(brief !== undefined ? { brief } : {}),
      ...(maxTurns !== undefined ? { maxTurns } : {})
    })
    printResult(result, json, ({ delegation }) => {
      const turns = delegation.discussion ? `, at most ${delegation.discussion.maxTurns} turns` : ''
      return `Opened a discussion with ${delegation.toBotId ?? delegation.toAccountId}: ${delegation.subject} [${delegation.id}]${turns}. Its card in the chat shows how it goes.`
    })
  }
}
