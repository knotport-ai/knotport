// One help line per `bot item` flag; each spec's notes carry the full rules.
const ID = '--id <n>               The item number; also accepted positionally'
const TITLE = "--title <text>         The item's title"
const DESCRIPTION = '--description <markdown> What the item is about ("" clears it)'
const DONE_MEANS = '--done-means <text>    The checklist the delivered result is held to'
const SELF_CLOSING =
  '--self-closing         A lookup or answer with nothing to hand over; you may close it yourself'
const EXPECTED_VERSION = '--expected-version <n> Only write if the item is still at this version'
const SUPERSEDES =
  '--supersedes <n>       Close your own open item <n> as replaced by this one; repeat for several'
const FORCE_OPEN_WORK =
  "--force                Close with open work linked; never stands in for your owner's acceptance"

export const BOT_ITEM_ADD_FLAG_HELP: Readonly<Record<string, string>> = {
  title: TITLE,
  description: DESCRIPTION,
  'done-means': DONE_MEANS,
  status: '--status <status>      planned or in-progress',
  link: '--link <ref>           Link a worker (dispatch:<ctx_id>), PR, URL or file; repeat for several',
  'self-closing': SELF_CLOSING,
  supersedes: SUPERSEDES,
  for: '--for bot:<name>       Make the item for another bot',
  chat: '--chat <id>            Make the item in another of your chats'
}

export const BOT_ITEM_SET_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  'expected-version': EXPECTED_VERSION,
  title: TITLE,
  description: DESCRIPTION,
  'done-means': DONE_MEANS,
  status:
    '--status <status>      planned, in-progress, waiting, needs-you, done or canceled (deliver, not done)',
  intent:
    '--intent <intent>      Required with needs-you: verify (check a result) or decision (choose or authorize)',
  comment: '--comment <text>       Add a comment with this change',
  file: '--file <path>          Attach a file to the --comment; repeat for several',
  ask: '--ask <question>       A question for your owner, one line ending in ?; repeat for several',
  option: '--option <label>       A quick-reply choice for the last --ask ("<label> | <detail>")',
  recommended: '--recommended <n>      The --option you recommend for the last --ask',
  multi: '--multi                Let your owner pick several options of the last --ask',
  'self-closing': SELF_CLOSING,
  'waits-on':
    '--waits-on <kind>      Required with waiting: person, event, dependency or time; your owner is needs-you',
  note: '--note <text>          With waiting: what wakes you, one line up to 200 characters',
  reason: '--reason <text>        Why, with --status canceled',
  force: FORCE_OPEN_WORK
}

export const BOT_ITEM_DELIVER_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  summary: '--summary <text>       What changed, where it is, how to check it against done means',
  maturity:
    '--maturity <m>         Always pass: local-only, pushed, pr-open, merged or none (no code)',
  commit: '--commit <sha>         The commit you hand over',
  branch: '--branch <name>        The branch you hand over',
  file: '--file <path>          Attach a file to the delivery; repeat for several',
  'needs-acceptance':
    '--needs-acceptance     Your owner must accept it first: irreversible or outward-facing; needs --why',
  why: '--why <text>           Why your owner must accept it first',
  supersedes: SUPERSEDES,
  ask: '--ask <question>       The question line when they accept it ("Accept this delivery?")',
  'expected-version': EXPECTED_VERSION
}

export const BOT_ITEM_COMMENT_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  text: "--text <text>          The comment's text",
  file: '--file <path>          Attach a file (screenshots show as images); repeat for several'
}

export const BOT_ITEM_DONE_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  note: '--note <text>          A closing note',
  force: FORCE_OPEN_WORK,
  reason: '--reason <text>        Why you close it with --force'
}

export const BOT_ITEM_CANCEL_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  reason: '--reason <text>        Why the item was dropped',
  force: '--force                Drop it even with an open PR, live worker or active wait linked'
}

export const BOT_ITEM_LINK_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  ref: '--ref <ref>            A worker, PR, URL or file to link'
}

export const BOT_ITEM_REASSIGN_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  to: '--to <bot:<name>|owner> Who takes the item: another bot (woken) or your owner',
  chat: "--chat <id>            The other bot's chat to put it in",
  note: '--note <text>          Why you hand it over',
  'expected-version': EXPECTED_VERSION
}

export const BOT_ITEM_LIST_FLAG_HELP: Readonly<Record<string, string>> = {
  bot: "--bot <name>           Another bot's items",
  status: '--status <s>[,<s>]     Only these statuses; wins over --all',
  all: '--all                  Include closed items',
  chat: '--chat <id>            Only items of this chat',
  here: "--here                 Only this chat's items",
  link: '--link <ref>           Only items linking this PR, URL or file',
  limit: '--limit <n>            Items per page (default 50, at most 100)',
  cursor: '--cursor <c>           Cursor printed with the previous page'
}

export const BOT_ITEM_SHOW_FLAG_HELP: Readonly<Record<string, string>> = {
  id: ID,
  after: '--after <eventId>      Only the events after this one'
}
