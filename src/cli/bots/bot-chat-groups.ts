import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { printResult } from '../output/command-result-output'
import type { CommandHandler } from '../dispatch/dispatch'
import type { ChatTopics } from '../../shared/bots/bot-chat-topics'
import { groupCommandNames } from './bot-chat-group-commands'
import { callBots, findBot } from './bot'

function change(action: string, flags: Map<string, string | boolean>) {
  const value = (key: string) => getRequiredStringFlag(flags, key)
  switch (action) {
    case 'create':
      return { action, name: value('name') }
    case 'rename':
      return { action, id: value('group'), name: value('name') }
    case 'delete':
      return { action, id: value('group') }
    case 'assign':
      return { action, chatId: value('chat'), groupId: value('group') }
    case 'ungroup':
      return { action, chatId: value('chat') }
    case 'reorder':
      return { action, ids: value('ids').split(',') }
    case 'apply': {
      const raw = value('plan')
      try {
        const plan = JSON.parse(raw)
        return { action, groups: plan.groups, assignments: plan.assignments }
      } catch {
        throw new RuntimeClientError('invalid_argument', 'Expected a JSON object for --plan')
      }
    }
    default:
      return { action }
  }
}
function handler(action: string): CommandHandler {
  return async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')
    const target = selector ? { botId: (await findBot(client, selector)).id } : {}
    const read = action === 'list'
    const result = await callBots<ChatTopics>(
      client,
      read ? 'bots.chats.group.list' : 'bots.chats.group.write',
      {
        ...target,
        ...callerChat(),
        ...(read ? {} : { change: change(action, flags), force: flags.has('force') })
      }
    )
    printResult(result, json, (value) => JSON.stringify(value, null, 2))
  }
}
export const BOT_CHAT_GROUP_HANDLERS = Object.fromEntries(
  groupCommandNames.map((action) => [`bot chats group ${action}`, handler(action)])
)
