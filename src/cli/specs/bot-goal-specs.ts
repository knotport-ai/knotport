import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import {
  GOAL_ACTION_KINDS,
  GOAL_WORK_KINDS,
  GOAL_ALLOWED_ACTIONS,
  GOAL_AUTONOMY,
  GOAL_FINDING_SOURCES,
  GOAL_LIMITS
} from '../../shared/bots/bot-goals'
import { GOAL_PROBE_ADAPTERS } from '../../shared/bots/bot-goal-probes'

const SOURCE_NOTES = [
  `--source names what to watch, as <adapter>:<key>=<value>,... and repeats. Adapters: ${GOAL_PROBE_ADAPTERS.join(', ')}.`,
  'For example github_poll:repo=acme/api,what=pulls (or issues, checks); connector_event:source=github,events=ci_failed,in=acme/api; slack_cursor:channel=C0123; linear_cursor:team=ENG; group_chat:groupId=<id>; local_git:path=/path/to/repo; items. Repeat a key to give it several values.',
  '--urgent-when names an event, with fields that must match, that may be brought up at once instead of in the next digest: ci_failed:conclusion=failure. It repeats and applies to every --source.'
]

const INTENT = `--intent <text (up to ${GOAL_LIMITS.intent} characters)>`

const GOAL_FLAGS = [
  'title',
  'intent',
  'preview',
  'source',
  'urgent-when',
  'autonomy',
  'allow',
  'digest',
  'quiet',
  'every-day'
]

/** `knotport bot goal`, `finding` and `proposal`: what a bot keeps watching and brings its owner. */
export const BOT_GOAL_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'goal', 'create'],
    summary: 'Ask your owner to confirm a goal: something you keep watching for them',
    searchKeywords: ['automation', 'watch', 'monitor'],
    usage: `knotport bot goal create --title <text> ${INTENT} [--source <adapter:key=value,...>]... [--urgent-when <event[:key=value,...]>]... [--autonomy ${GOAL_AUTONOMY.join('|')}] [--allow <action>]... [--digest morning,afternoon|none] [--quiet 22:00-08:00|none] [--every-day] [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, ...GOAL_FLAGS],
    repeatableFlags: ['source', 'urgent-when', 'allow'],
    booleanFlags: ['every-day'],
    notes: [
      'Run it from your chat when your owner asks you to keep an eye on something. It starts only when they confirm it, and looks at nothing older than that moment.',
      ...SOURCE_NOTES,
      `--autonomy: observe only proposes; prep also has drafts ready; auto_safe also takes the actions named with --allow (${GOAL_ALLOWED_ACTIONS.join(', ')}). For its first week a goal only observes. Merging, pushing to a shared branch and messaging people always wait for your owner.`
    ]
  },
  {
    path: ['bot', 'goal', 'suggest'],
    summary: 'Offer your owner a goal for something you saw repeat, on their goals shelf',
    usage: `knotport bot goal suggest --title <text> ${INTENT} --preview <what a digest would say> [--source <adapter:key=value,...>]... [--urgent-when <event[:key=value,...]>]... [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, ...GOAL_FLAGS],
    repeatableFlags: ['source', 'urgent-when', 'allow'],
    booleanFlags: ['every-day'],
    notes: ['One a week from your chats; one your owner dismissed is refused.', ...SOURCE_NOTES]
  },
  {
    path: ['bot', 'goal', 'list'],
    summary: "List a bot's goals and the ones waiting for its owner's yes",
    usage: 'knotport bot goal list [--bot <name>] [--all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'all'],
    booleanFlags: ['all'],
    notes: ['--all includes archived goals.']
  },
  {
    path: ['bot', 'goal', 'show'],
    summary: 'Show one goal: what it watches, what it may do and what it proposed',
    usage: 'knotport bot goal show <goal id> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'id'],
    positionalArgs: ['id']
  },
  {
    path: ['bot', 'goal', 'set'],
    summary: 'Ask your owner to change, pause or resume a goal',
    usage: `knotport bot goal set <goal id> [--title <text>] [${INTENT}] [--autonomy ${GOAL_AUTONOMY.join('|')}] [--allow <action>]... [--digest morning,afternoon|none] [--quiet 22:00-08:00|none] [--every-day|--weekdays-only] [--pause|--resume] [--json]`,
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'id',
      'title',
      'intent',
      'autonomy',
      'allow',
      'digest',
      'quiet',
      'every-day',
      'weekdays-only',
      'pause',
      'resume'
    ],
    positionalArgs: ['id'],
    repeatableFlags: ['allow'],
    booleanFlags: ['every-day', 'weekdays-only', 'pause', 'resume'],
    notes: ['The change waits for your owner’s yes.', '--allow replaces the whole list of actions.']
  },
  {
    path: ['bot', 'goal', 'archive'],
    summary: 'Ask your owner to end a goal',
    usage: 'knotport bot goal archive <goal id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    positionalArgs: ['id']
  },
  {
    path: ['bot', 'finding', 'record'],
    summary: 'Keep something you came across for your goals to weigh',
    usage: `knotport bot finding record --source ${GOAL_FINDING_SOURCES.join('|')} --key <stable id> --summary <text> [--url <url>] [--goal <goal id>]... [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, 'source', 'key', 'summary', 'url', 'goal'],
    repeatableFlags: ['goal'],
    notes: [
      '--key is the thing’s own id where it lives, such as acme/api#42: the same key recorded twice is one finding.',
      'Your owner is not told; a goal brings it up if it matters.'
    ]
  },
  {
    path: ['bot', 'finding', 'link'],
    summary: 'Join findings that are one story, so they are proposed once',
    usage:
      'knotport bot finding link --cluster <id|new> --finding <finding id>... [--title <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'cluster', 'finding', 'title'],
    repeatableFlags: ['finding']
  },
  {
    path: ['bot', 'finding', 'list'],
    summary: "List what a bot's goals have found",
    usage:
      'knotport bot finding list [--bot <name>] [--goal <goal id>] [--cluster <id>] [--raw] [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'goal', 'cluster', 'raw', 'limit'],
    booleanFlags: ['raw'],
    notes: ['--raw includes archived findings.']
  },
  {
    path: ['bot', 'proposal', 'draft'],
    summary: 'Propose a next step for a goal, citing what it is based on',
    usage: `knotport bot proposal draft --goal <goal id> --title <text> --why <text> --ask <text> --action ${GOAL_ACTION_KINDS.join('|')} [--target <owner/repo|place id>] [--kind ${GOAL_WORK_KINDS.join('|')}] [--assign <bot>] [--urgent] --evidence <finding id>... [--json]`,
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'goal',
      'title',
      'why',
      'ask',
      'action',
      'target',
      'kind',
      'assign',
      'urgent',
      'evidence'
    ],
    repeatableFlags: ['evidence'],
    booleanFlags: ['urgent'],
    notes: [
      'Your owner sees it in the goal’s next digest. --ask is what you do once they say go ahead.',
      'Knotport works out where the work would land; you cannot set it.',
      '--kind tells apart two pieces of work on one thing: a review of a pull request and a fix of it are two.',
      'It is work you would do yourself. Only the Superagent hands work to another bot, named with --assign, and that bot starts it in its own Home Chat.'
    ]
  },
  {
    path: ['bot', 'proposal', 'withdraw'],
    summary: 'Take back a proposal that no longer applies',
    usage: 'knotport bot proposal withdraw <proposal id> --reason <text> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'reason'],
    positionalArgs: ['id']
  }
]
