import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CliCallerRole, CommandSpec } from '../discovery/command-spec'
import {
  BOT_ITEM_ADD_FLAG_HELP,
  BOT_ITEM_CANCEL_FLAG_HELP,
  BOT_ITEM_COMMENT_FLAG_HELP,
  BOT_ITEM_DELIVER_FLAG_HELP,
  BOT_ITEM_DONE_FLAG_HELP,
  BOT_ITEM_LINK_FLAG_HELP,
  BOT_ITEM_LIST_FLAG_HELP,
  BOT_ITEM_REASSIGN_FLAG_HELP,
  BOT_ITEM_SET_FLAG_HELP,
  BOT_ITEM_SHOW_FLAG_HELP
} from './bot-item-flag-help'

// Bots find these in help, search and agent-context; other callers see them only by typing the group.
const BOT_ONLY: readonly CliCallerRole[] = ['bot']

const ITEM_NOTES = [
  "Run from a bot's chat: the item belongs to that bot and chat. Numbers are per computer; --environment reads another one.",
  'Each text flag has a -file twin that reads a file or - (stdin), so quotes and backticks need no escaping.'
]

const SUPERSEDES_NOTE =
  '--supersedes <n> closes another of your own open items as replaced by this one, in the same write, and ends any question still waiting on it. Repeat it for several.'

const WRITE_FLAGS = GLOBAL_FLAGS

export const BOT_ITEM_ASK_BOOLEAN_FLAGS = ['multi'] as const

export const BOT_ITEM_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'item', 'add'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_ADD_FLAG_HELP,
    summary: 'Track a deliverable or a decision for your owner as an item',
    usage:
      'knotport bot item add --title <text> [--description <markdown>] [--done-means <text>] [--status planned|in-progress] [--link <ref>]... [--self-closing] [--supersedes <n>]... [--for bot:<name>] [--chat <id>] [--json]',
    allowedFlags: [
      ...WRITE_FLAGS,
      'title',
      'description',
      'description-file',
      'done-means',
      'done-means-file',
      'status',
      'link',
      'self-closing',
      'supersedes',
      'for',
      'chat'
    ],
    repeatableFlags: ['link', 'supersedes'],
    booleanFlags: ['self-closing'],
    notes: [
      ...ITEM_NOTES,
      '--done-means is the checklist the result is held to; hand it over with `bot item deliver`, which leaves its summary and revision on the item. --self-closing marks a lookup or answer with nothing to hand over, which `done` closes; it is refused with a worker or PR link, and ignored once one appears.',
      'Before adding an item about a PR, issue or thread, run `knotport bot item list --link <it>`; if one already covers it, update that item. A new result for the same request is the next revision on its item, not a new item.',
      SUPERSEDES_NOTE,
      'For work already underway, --link its workers (dispatch:<ctx_id>) and its PR by full URL when known; workers started later with `worker-start --item <n>` link themselves.',
      '--for bot:<name> makes the item for another bot, in its Home Chat or --chat; --chat alone makes it in another of your own chats. Either is sent as a request, carrying whom your turn is for, and a refused request makes no item.'
    ]
  },
  {
    path: ['bot', 'item', 'set'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_SET_FLAG_HELP,
    summary: "Change an item's details or status, or ask your owner to verify or decide",
    // Asking the owner to approve or decide is --status needs-you --intent decision; bots search for
    // it in approval words, not item words.
    searchKeywords: ['decision', 'approval', 'authorize', 'escalation', 'needs-you'],
    usage:
      'knotport bot item set <id> [--expected-version <n>] [--title <text>] [--description <markdown>] [--done-means <text>] [--status planned|in-progress|waiting|needs-you|done|canceled] [--intent verify|decision] [--comment <text> [--file <path>]...] [--ask <question> [--option <label>[ | <detail>]]... [--recommended <n>] [--multi]]... [--self-closing] [--waits-on person|event|dependency|time] [--note <why>] [--reason <why>] [--force] [--json]',
    repeatableFlags: ['ask', 'option', 'recommended', 'file'],
    booleanFlags: [...BOT_ITEM_ASK_BOOLEAN_FLAGS, 'force', 'self-closing'],
    allowedFlags: [
      ...WRITE_FLAGS,
      'id',
      'expected-version',
      'title',
      'description',
      'description-file',
      'done-means',
      'done-means-file',
      'status',
      'intent',
      'waits-on',
      'note',
      'note-file',
      'reason',
      'reason-file',
      'force',
      'comment',
      'comment-file',
      'ask',
      'option',
      'recommended',
      'multi',
      'self-closing',
      'file'
    ],
    positionalArgs: ['id'],
    notes: [
      ...ITEM_NOTES,
      'Use --expected-version with the Version from `knotport bot item show` when acting on an item you read. If it changed, read it again and decide whether the update still applies.',
      'A finished result is handed over with `knotport bot item deliver <id> --summary ...`, not --status done. --status needs-you --intent verify asks them to check something without handing the item over (their answer returns it to In progress).',
      "Needs you is one normal comment for your owner: --status needs-you --intent verify|decision --comment '<context>' --ask '<question>' --option '<choice>' --option '<choice>' [--recommended <n>], e.g. --status needs-you --intent decision --comment 'The reviewer is out until Monday.' --ask 'Merge without the review?' --option 'Merge now' --option 'Wait for Monday' --recommended 2. --intent is required: verify when your owner needs to open, read or test a delivered result, such as a change you merged, deployed or fixed (with the concrete check in --comment or --ask), and decision when they need to choose or authorize an action. Use it only for what you cannot go on without; a finished result is delivered instead. --comment is the context, --ask the question line under it (one line under 140 characters, ending in ?), and each --option a quick-reply button under that question ('<label> | <detail>' adds a hint). One decision per --ask; several --ask in one set are fine, each with its own options, and each waits for its own answer. --multi lets your owner pick several options of that question in one reply. A Tip after the write means it posted but may be hard to read. Needs you always asks: without an --ask, use `bot item comment`.",
      'Your owner answers with a quick reply or in their own words, as a normal comment; each answer arrives separately in your mail. Only the last answer moves the item to In progress. A new set of questions replaces any earlier ones still unanswered, so include an earlier question again only if it still matters.',
      "--status waiting needs --waits-on and --note. --waits-on says what kind of thing it waits on: person (a reviewer, a teammate, a vendor), event (CI, a deploy, a service), dependency (another item, another bot's or team's work) or time (a set time, a usage reset). Your owner is none of them: waiting on your owner is --status needs-you. --note is one line, up to 200 characters, naming what will wake you (a wait, a reminder or auto-continue), e.g. --waits-on event --note 'CI on #47193; a wait wakes me'. Workers you start, reviewers included, are your own work: In progress, not Waiting; starting or linking one moves it back, and comments keep it Waiting. Waiting is only for what none of your workers is doing: CI with no worker on it, a deploy, a teammate's review or reply, a usage reset.",
      '--comment goes with any --status and is recorded with the move, with any --file attached to it. --status done is `done`: where your owner accepts deliveries it refuses (owner_acceptance_required) on a deliverable item (any worker, PR or attachment, or no --self-closing declaration) until they accept it, and --force never stands in for that. --self-closing declares a lookup with nothing to hand over, which you may close yourself (refused once a worker, PR or attachment is on the item). --status canceled needs --reason, like `cancel`.',
      'Reopen your closed item with --status planned or in-progress (field changes on a closed item come only with a reopen); one your owner canceled, ask about on the item instead. --description "" clears it.'
    ]
  },
  {
    path: ['bot', 'item', 'comment'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_COMMENT_FLAG_HELP,
    summary: 'Add what your owner would want to read later to an item',
    usage: 'knotport bot item comment <id> --text <text> [--file <path>]... [--json]',
    allowedFlags: [...WRITE_FLAGS, 'id', 'text', 'text-file', 'file'],
    repeatableFlags: ['file'],
    positionalArgs: ['id'],
    notes: [
      ...ITEM_NOTES,
      '--file attaches a file to the comment (repeat it): screenshots show as images your owner can open, other files (logs, PDF, HTML) as files. Up to 20 images and 10 other files, 50 MB each; one unreadable file posts nothing.',
      "Allowed in any status, closed included. Put worker results here, not in chat. You can also comment on an item you made for another bot with --for: it goes to that item's chat as your request, carrying whom your turn is for."
    ]
  },
  {
    path: ['bot', 'item', 'deliver'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_DELIVER_FLAG_HELP,
    summary: "Hand over an item's result, closing it unless your owner must accept it",
    searchKeywords: ['acceptance', 'irreversible', 'finished'],
    usage:
      'knotport bot item deliver <id> --summary <text> --maturity local-only|pushed|pr-open|merged|none [--commit <sha>] [--branch <name>] [--file <path>]... [--needs-acceptance --why <text>] [--supersedes <n>]... [--ask <question>] [--expected-version <n>] [--json]',
    allowedFlags: [
      ...WRITE_FLAGS,
      'id',
      'summary',
      'summary-file',
      'maturity',
      'commit',
      'branch',
      'file',
      'needs-acceptance',
      'why',
      'supersedes',
      'ask',
      'expected-version'
    ],
    booleanFlags: ['needs-acceptance'],
    repeatableFlags: ['file', 'supersedes'],
    positionalArgs: ['id'],
    notes: [
      ...ITEM_NOTES,
      'Posts your summary (what changed, where it is, how to check it against done means) with any --file attached. At --maturity none or merged, with nothing asked, it closes the item without asking your owner anything; they can still send it back with Request changes, which reopens it. Any other delivery waits in Needs you, and pushed or unstated work does so even where they let you close the item. On a local-only one they have it pushed, accept it as it is or send it back, unless they let you close that item yourself. While a PR, worker or wait on it is open, the delivery is recorded and the item stays open: the write says what is open, and `done` closes it once that clears.',
      'Pass --needs-acceptance --why \'<why>\' only for a result that is irreversible or reaches people outside: the item then goes to Needs you with Accept, which closes it, and Request changes, which returns it to In progress with their notes. The same happens on every delivery where your owner asked to accept them. --ask replaces that question line ("Accept this delivery?") and is not posted on a delivery that asks nothing.',
      "Each delivery is the item's next revision (v1, v2, ...), printed after the write and listed by `show`. An acceptance names the revision it accepted: once a newer revision, worker, PR or attachment lands on the item, that acceptance no longer closes it, and you deliver again for a fresh one.",
      SUPERSEDES_NOTE,
      'Pass --maturity on every delivery. It says how far the work got, shown to your owner beside the delivery: local-only (nothing pushed yet), pushed (on a remote branch, no PR), pr-open (an open or draft PR), merged, or none (no code change: a document, an answer, a release). Without it, Knotport reads only the PRs linked to the item, never your summary; with no PR to read, the delivery waits for your owner to check. Once an item is reopened or sent back, a merged PR linked before then no longer counts, unless --commit is its head. --commit <sha> and --branch <name> name what you hand over.'
    ]
  },
  {
    path: ['bot', 'item', 'done'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_DONE_FLAG_HELP,
    summary: 'Close an item whose work has cleared; hand a result over with deliver',
    usage: 'knotport bot item done <id> [--note <text>] [--force --reason <text>] [--json]',
    booleanFlags: ['force'],
    allowedFlags: [...WRITE_FLAGS, 'id', 'note', 'note-file', 'force', 'reason', 'reason-file'],
    positionalArgs: ['id'],
    notes: [
      ...ITEM_NOTES,
      'For a --self-closing item, or one already delivered whose PR, worker or wait has since cleared. Hand a finished result over with `knotport bot item deliver <id> --summary ...` instead: that leaves its summary and revision on the item, and closes it. Refused while the latest delivery is local-only and your owner has not accepted it.',
      'Where your owner accepts deliveries, refuses (owner_acceptance_required) on a deliverable item: one with a worker, PR or attachment, or one not declared --self-closing. Their Accept closes it.',
      "Refuses while an open/draft PR, live worker, or active wait is linked (refreshing linked PRs once first). Pass --force --reason '...' only when closing with open work is intentional; --force never stands in for your owner's acceptance. A delivery that is pushed, or whose maturity nobody stated, waits for your owner's answer: moving the item to another status does not free it, delivering it again does."
    ]
  },
  {
    path: ['bot', 'item', 'cancel'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_CANCEL_FLAG_HELP,
    summary: 'Close an item that was dropped, with the reason',
    usage: 'knotport bot item cancel <id> --reason <text> [--force] [--json]',
    booleanFlags: ['force'],
    allowedFlags: [...WRITE_FLAGS, 'id', 'reason', 'reason-file', 'force'],
    positionalArgs: ['id'],
    notes: [
      ...ITEM_NOTES,
      'Refuses while an open/draft PR, live worker, or active wait is linked. Pass --force (with --reason) only when dropping open work is intentional.'
    ]
  },
  {
    path: ['bot', 'item', 'link'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_LINK_FLAG_HELP,
    summary: 'Link workers, PRs, URLs or files to an item',
    usage: 'knotport bot item link <id> <ref>... [--json]',
    allowedFlags: [...WRITE_FLAGS, 'id', 'ref'],
    repeatableFlags: ['ref'],
    positionalArgs: ['id', 'ref'],
    variadicPositional: true,
    notes: [
      ...ITEM_NOTES,
      "<ref> is dispatch:<ctx_id>, automation:<id>, pr:<owner/repo#n> (or the PR URL), a URL or a file path. Terminal handles (`term_…`, `terminal:…`) and agent session IDs (`knotport_session_id:…`) are refused: hand the task to an agent already running in a terminal with `knotport orchestration worker-start --terminal <handle> --item <n> --spec '...'`, which creates and links a worker. Workers started with `worker-start --item` link themselves. Items of other bots take your own workers, PRs, URLs and files too; their status stays with their bot."
    ]
  },
  {
    path: ['bot', 'item', 'reassign'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_REASSIGN_FLAG_HELP,
    summary: 'Reassign an open item to another bot or to your owner',
    usage:
      'knotport bot item reassign <id> --to <bot:<name>|owner> [--chat <id>] [--note <text>] [--expected-version <n>] [--json]',
    allowedFlags: [...WRITE_FLAGS, 'id', 'to', 'chat', 'note', 'note-file', 'expected-version'],
    positionalArgs: ['id'],
    notes: [
      ...ITEM_NOTES,
      'Assign to another bot (--to bot:<name>, waking it) or owner (--to owner, no wake); never a worker.'
    ]
  },
  {
    path: ['bot', 'item', 'list'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_LIST_FLAG_HELP,
    summary: "List a bot's items, newest change first",
    usage:
      'knotport bot item list [--bot <name>] [--status <s>[,<s>]] [--all] [--chat <id>|--here] [--link <ref>] [--limit <n>] [--cursor <c>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'status',
      'all',
      'chat',
      'here',
      'link',
      'everyone',
      'limit',
      'cursor'
    ],
    notes: [
      'Open items (Needs you, In progress, Waiting, Planned) by default; --all adds closed ones; --status picks exact statuses and wins over --all.',
      '--link <ref> lists only items linking that PR, URL or file; a PR URL and pr:<owner/repo#n> match.',
      '50 a page (at most 100 with --limit); pass the printed --cursor for the next page.'
    ]
  },
  {
    path: ['bot', 'item', 'show'],
    visibility: BOT_ONLY,
    flagHelp: BOT_ITEM_SHOW_FLAG_HELP,
    summary: 'Show one item and its activity',
    usage: 'knotport bot item show <id> [--after <eventId>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'after'],
    positionalArgs: ['id'],
    notes: ['--after e41 prints only the events after e41; each update you get names its event.']
  }
]
