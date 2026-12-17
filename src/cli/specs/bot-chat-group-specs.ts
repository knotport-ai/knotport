import { groupCommands } from '../bots/bot-chat-group-commands'
import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_CHAT_GROUP_SPECS = Object.entries(groupCommands).map(
  ([action, [summary, args]]): CommandSpec => {
    const force = ['apply', 'assign', 'ungroup', 'rename', 'delete'].includes(action)
    const flags = Array.from(args.matchAll(/--(\w+)/g), (m) => m[1])
    return {
      path: ['bot', 'chats', 'group', action],
      summary,
      usage: [
        'knotport bot chats group',
        action,
        args,
        '[--bot <name>]',
        force ? '[--force]' : '',
        '[--json]'
      ]
        .filter(Boolean)
        .join(' '),
      allowedFlags: [...GLOBAL_FLAGS, 'bot', ...flags, ...(force ? ['force'] : [])],
      valueFlags: flags,
      notes: [
        'Manual placements and names are protected. Only use --force with explicit permission.',
        ...(action === 'apply'
          ? [
              'Plan format: {"groups":[{"id":"papers","name":"Papers"}],"assignments":[{"chatId":"<id>","groupId":"papers"}]}. Use null to ungroup.'
            ]
          : [])
      ]
    }
  }
)
