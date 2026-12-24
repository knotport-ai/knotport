// `/` commands in People 1:1 and group chats, shared by desktop and phone: which ones a chat lists,
// when each one can run, and where a draft is a command at all. A command never reaches the other
// side as text; they see only what it makes (an `@Bot` message, a task card, a discussion card).

export type PeopleSlashChatKind = 'direct' | 'group'

export type PeopleSlashCommandId =
  | 'ask'
  | 'delegate'
  | 'discuss'
  | 'summarize'
  | 'doc'
  | 'private'
  | 'invite'

/** The palette's two groups: things a Bot does, and things about this chat. */
export type PeopleSlashCommandSection = 'bots' | 'chat'

export type PeopleSlashArgument = 'question' | 'task' | 'topic' | 'title'

export type PeopleSlashCommandDefinition = {
  id: PeopleSlashCommandId
  section: PeopleSlashCommandSection
  /** Chats that list it at all; elsewhere it is hidden, never greyed. */
  chats: readonly PeopleSlashChatKind[]
  argument: PeopleSlashArgument | null
  /** Enter waits for the argument before it runs: a discussion needs a topic, a doc a title. */
  argumentRequired?: true
  /** Other names typing finds it by. */
  aliases: readonly string[]
}

export const PEOPLE_SLASH_COMMANDS: readonly PeopleSlashCommandDefinition[] = [
  { id: 'ask', section: 'bots', chats: ['direct', 'group'], argument: 'question', aliases: [] },
  {
    id: 'delegate',
    section: 'bots',
    chats: ['direct', 'group'],
    argument: 'task',
    aliases: ['task']
  },
  {
    id: 'discuss',
    section: 'bots',
    chats: ['direct', 'group'],
    argument: 'topic',
    argumentRequired: true,
    aliases: ['debate']
  },
  {
    id: 'summarize',
    section: 'bots',
    chats: ['direct', 'group'],
    argument: null,
    aliases: ['recap', 'summary']
  },
  {
    id: 'doc',
    section: 'chat',
    chats: ['direct', 'group'],
    argument: 'title',
    argumentRequired: true,
    aliases: ['document']
  },
  { id: 'private', section: 'chat', chats: ['direct'], argument: null, aliases: ['encrypt'] },
  { id: 'invite', section: 'chat', chats: ['group'], argument: null, aliases: ['add'] }
]

/** What the availability rules read about the chat at hand. */
export type PeopleSlashContext = {
  kind: PeopleSlashChatKind
  /** Bots `@` can reach here: yours, and others' that are shared with you. */
  mentionableBots: number
  /** Your own Bots that are members of this chat now. */
  ownBotsHere: number
  /** Other people's Bots that are members of this chat now. */
  peerBotsHere: number
  /** Your Bots on this computer, which can answer you privately. */
  localBots: number
  /** A 1:1 chat in Private mode (end-to-end encrypted). */
  privateMode: boolean
  /** Whether this account's server offers shared docs; null until it has said. */
  documents: boolean | null
  /** The chat takes no messages now: the person left, or the group closed. */
  closed: boolean
  /** Whether you may add people and Bots to this group. */
  canInvite: boolean
}

export type PeopleSlashUnavailableReason =
  | 'closed'
  | 'private-mode'
  | 'needs-bot'
  | 'needs-second-bot'
  | 'needs-own-bot'
  | 'needs-peer-bot'
  | 'needs-local-bot'
  | 'docs-checking'
  | 'docs-off'
  | 'cannot-invite'

export type PeopleSlashAvailability =
  | { ready: true }
  | { ready: false; reason: PeopleSlashUnavailableReason }

const READY: PeopleSlashAvailability = { ready: true }
const unavailable = (reason: PeopleSlashUnavailableReason): PeopleSlashAvailability => ({
  ready: false,
  reason
})

/** Whether a listed command can run now, and if not, the one reason the row shows. A command that
 *  can't do what it says is greyed with that reason; it never quietly does something smaller. */
export function peopleSlashAvailability(
  id: PeopleSlashCommandId,
  context: PeopleSlashContext
): PeopleSlashAvailability {
  if (context.closed) {
    return unavailable('closed')
  }
  switch (id) {
    case 'ask':
      return context.mentionableBots > 0 ? READY : unavailable('needs-bot')
    case 'delegate':
      return context.privateMode ? unavailable('private-mode') : READY
    case 'discuss':
      // The server opens discussions only between two Bots of different owners, and not end-to-end
      // encrypted; this asks for exactly that, never a one-off question in its place.
      if (context.privateMode) {
        return unavailable('private-mode')
      }
      if (context.ownBotsHere + context.peerBotsHere < 2) {
        return unavailable('needs-second-bot')
      }
      if (context.ownBotsHere === 0) {
        return unavailable('needs-own-bot')
      }
      return context.peerBotsHere > 0 ? READY : unavailable('needs-peer-bot')
    case 'summarize':
      if (context.privateMode) {
        return unavailable('private-mode')
      }
      return context.localBots > 0 ? READY : unavailable('needs-local-bot')
    case 'doc':
      if (context.privateMode) {
        return unavailable('private-mode')
      }
      return context.documents === null
        ? unavailable('docs-checking')
        : context.documents
          ? READY
          : unavailable('docs-off')
    case 'private':
      return READY
    case 'invite':
      return context.canInvite ? READY : unavailable('cannot-invite')
  }
}

/** No Bot can act here at all: none to mention and none of yours on this computer. The palette then
 *  lists one `Add a Bot to use these` line in place of the Bot commands. */
export function peopleSlashHasNoBots(context: PeopleSlashContext): boolean {
  return context.mentionableBots === 0 && context.localBots === 0
}

// Only a draft that starts with `/` and a plain word is a command: `and/or`, URLs, `//` and paths
// such as `/usr/local/bin` stay messages, as does anything after the first space or line.
const LEADING_COMMAND = /^\/([A-Za-z][A-Za-z-]*)?$/
const COMMAND_WITH_ARGUMENT = /^\/([A-Za-z][A-Za-z-]*)(?:[ \t]+([\s\S]*))?$/

/** The command name typed so far when the caret sits in a draft-leading `/word`; null otherwise. */
export function matchPeopleSlashTrigger(draft: string, caret: number): string | null {
  const before = draft.slice(0, caret)
  const token = draft.match(/^\S*/)?.[0] ?? ''
  if (caret > token.length || !LEADING_COMMAND.test(token)) {
    return null
  }
  return before.slice(1)
}

export function peopleSlashCommandsFor(
  kind: PeopleSlashChatKind
): readonly PeopleSlashCommandDefinition[] {
  return PEOPLE_SLASH_COMMANDS.filter((command) => command.chats.includes(kind))
}

function nameRank(command: PeopleSlashCommandDefinition, query: string): number | null {
  const q = query.toLowerCase()
  if (!q) {
    return 0
  }
  if (command.id.startsWith(q)) {
    return command.id === q ? 0 : 1
  }
  if (command.aliases.some((alias) => alias.startsWith(q))) {
    return 2
  }
  return command.id.includes(q) ? 3 : null
}

/** The commands a chat lists for a query, best first; a section's order holds among equals. */
export function filterPeopleSlashCommands(
  kind: PeopleSlashChatKind,
  query: string
): PeopleSlashCommandDefinition[] {
  return peopleSlashCommandsFor(kind)
    .map((command, order) => ({ command, order, rank: nameRank(command, query) }))
    .filter((entry): entry is typeof entry & { rank: number } => entry.rank !== null)
    .sort((a, b) => (query ? a.rank - b.rank : 0) || a.order - b.order)
    .map(({ command }) => command)
}

/** The alias a query found a command by, for an `also /recap` hint; null when the name matched. */
export function peopleSlashAliasMatch(
  command: PeopleSlashCommandDefinition,
  query: string
): string | null {
  const q = query.toLowerCase()
  if (!q || command.id.includes(q)) {
    return null
  }
  return command.aliases.find((alias) => alias.startsWith(q)) ?? null
}

/** A whole draft that runs one of this chat's commands, with what follows its name. Folded names
 *  count; an unknown `/word` is a message. */
export function parsePeopleSlashCommand(
  kind: PeopleSlashChatKind,
  draft: string
): { id: PeopleSlashCommandId; argument: string } | null {
  const match = COMMAND_WITH_ARGUMENT.exec(draft.trim())
  if (!match) {
    return null
  }
  const name = match[1]!.toLowerCase()
  const command = peopleSlashCommandsFor(kind).find(
    (entry) => entry.id === name || entry.aliases.includes(name)
  )
  return command ? { id: command.id, argument: match[2]?.trim() ?? '' } : null
}

/** The command being given its argument: the caret sits past a known command's name and the space
 *  after it. Null while the name is still being typed, or when the draft isn't a command. */
export function matchPeopleSlashArgument(
  kind: PeopleSlashChatKind,
  draft: string,
  caret: number
): { id: PeopleSlashCommandId; argument: string } | null {
  const token = draft.match(/^\S*/)?.[0] ?? ''
  if (caret <= token.length || !/^[ \t]/.test(draft.slice(token.length))) {
    return null
  }
  return parsePeopleSlashCommand(kind, draft)
}
