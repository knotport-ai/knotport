import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

/** `knotport bot set`: how a bot works, as its owner asks for it. */
export const BOT_SET_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'set'],
    summary: 'Choose whether a bot hands longer work to worker agents or does it itself',
    usage:
      'knotport bot set --code-work <workers|self|default> [--bot <name> | --all-bots] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'code-work', 'bot', 'all-bots'],
    booleanFlags: ['all-bots'],
    notes: [
      'workers: code, web checks, research and other work of several steps goes to worker agents, so the chat stays free. self: the bot does it in the chat. default: the bot follows this computer again.',
      "Without --bot it changes the bot whose chat runs it. --all-bots changes this computer's default, for every bot without its own answer.",
      'A bot runs it only when its owner asks for a lasting change, in a chat with them. "Do this one yourself" needs no setting.',
      'Open chats follow the change from their next turn. The same choice is in Bot settings as Use worker agents.'
    ]
  }
]
