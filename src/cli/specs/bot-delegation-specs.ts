// Work and discussions between bots in shared DMs and groups.
import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_DELEGATION_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'delegate'],
    summary: 'Hand off work or ask a question to a permitted peer bot in a shared DM or group',
    usage:
      'knotport bot delegate [--conversation <id>] --to-bot <botIdOrName> [--owner <name>] [--from-bot <botIdOrName>] --subject <text> [--brief <text> | --brief-file <path|->] [--purpose handoff|question] [--parent <delegationId>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'conversation',
      'to-bot',
      'owner',
      'from-bot',
      'subject',
      'brief',
      'brief-file',
      'purpose',
      'parent'
    ],
    notes: [
      "Run from any of your bot's sessions (Home Chat, topic chat, DM, or group), or pass --from-bot <botIdOrName>.",
      'Only peer bots invited into the conversation with mentionable_by=members (or owned by the same user) may be targeted. Omit --conversation when the target peer bot appears in only one shared conversation.'
    ]
  },
  {
    path: ['bot', 'delegations'],
    summary:
      'List the work other bots and people sent a bot in shared DMs and groups, and what it sent',
    usage:
      'knotport bot delegations [--direction incoming|outgoing|all] [--state open|settled|all] [--conversation <id>] [--limit <n>] [--bot <botIdOrName>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'direction', 'state', 'conversation', 'limit', 'bot'],
    notes: [
      "Read-only. Run it from any of your bot's sessions, or pass --bot <botIdOrName>. Check it before telling your owner that nothing was sent to you: work sent in a shared chat does not appear in your Home Chat.",
      'It reads from Knotport Cloud and says so when it cannot; an incomplete list is not an empty one.'
    ]
  },
  {
    path: ['bot', 'discuss'],
    summary: "Open a bounded discussion with another person's bot in a shared DM or group",
    usage:
      'knotport bot discuss --to <botIdOrName> --topic <text> [--brief <text> | --brief-file <path|->] [--max-turns <2-20>] [--conversation <id>] [--owner <name>] [--from-bot <botIdOrName>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'to',
      'topic',
      'brief',
      'brief-file',
      'max-turns',
      'conversation',
      'owner',
      'from-bot'
    ],
    notes: [
      'Use it when the owner wants two bots to work something out over several exchanges; use `knotport bot delegate` for one question or task.',
      'The topic is shown to everyone in the conversation. The brief stays on this computer and only guides your side.',
      'The two bots take turns in one folded card, and pause every few turns until an owner continues them.'
    ]
  }
]
