// The Bot chat `/` menu's groups and folds, shared by desktop and phone: one row per action, with
// older or duplicate names kept as aliases so typing them still finds (and runs) the same row.

import type { SlashCommandSuggestion } from './native-chat-slash-commands'

export type NativeChatSlashCommandGroup = 'chat' | 'mode' | 'tools' | 'more'

export const NATIVE_CHAT_SLASH_COMMAND_GROUPS: readonly NativeChatSlashCommandGroup[] = [
  'chat',
  'mode',
  'tools',
  'more'
]

// Within a group, rows follow this order; a name no list holds is a provider's own and goes to More.
const GROUP_MEMBERS: Readonly<Record<Exclude<NativeChatSlashCommandGroup, 'more'>, string[]>> = {
  chat: [
    'side',
    'btw',
    'fork',
    'resume',
    'sessions',
    'clear',
    'new',
    'compact',
    'rename',
    'copy',
    'branch',
    'tree',
    'session',
    'timeline',
    'export',
    'archive',
    'delete'
  ],
  mode: [
    'plan',
    'default',
    'model',
    'models',
    'switch',
    'effort',
    'goal',
    'personality',
    'fast',
    'agent',
    'agents',
    'subagents',
    'permissions',
    'vim',
    'raw'
  ],
  tools: [
    'usage',
    'status',
    'context',
    'mcp',
    'mcps',
    'tools',
    'skills',
    'plugins',
    'hooks',
    'ide',
    'jobs',
    'ps',
    'stop',
    'connect',
    'logout'
  ]
}

const PLACEMENT = new Map<string, { group: NativeChatSlashCommandGroup; rank: number }>(
  NATIVE_CHAT_SLASH_COMMAND_GROUPS.flatMap((group) => {
    const names: readonly string[] = group === 'more' ? [] : GROUP_MEMBERS[group]
    return names.map((name, rank) => [name, { group, rank }] as const)
  })
)

export function nativeChatSlashCommandGroup(name: string): NativeChatSlashCommandGroup {
  return PLACEMENT.get(name)?.group ?? 'more'
}

/** Rows in group order (Chat, Mode, Account and Tools, More); More keeps the provider's own order. */
export function orderNativeChatSlashCommands<T extends Pick<SlashCommandSuggestion, 'name'>>(
  commands: readonly T[]
): T[] {
  const groupIndex = (name: string) =>
    NATIVE_CHAT_SLASH_COMMAND_GROUPS.indexOf(nativeChatSlashCommandGroup(name))
  return commands
    .map((command, index) => ({ command, index }))
    .sort(
      (a, b) =>
        groupIndex(a.command.name) - groupIndex(b.command.name) ||
        (PLACEMENT.get(a.command.name)?.rank ?? a.index) -
          (PLACEMENT.get(b.command.name)?.rank ?? b.index) ||
        a.index - b.index
    )
    .map(({ command }) => command)
}

function withAlias(command: SlashCommandSuggestion, alias: string): SlashCommandSuggestion {
  const aliases = command.aliases ?? []
  return aliases.includes(alias) ? command : { ...command, aliases: [...aliases, alias] }
}

function foldInto(
  rows: SlashCommandSuggestion[],
  from: string,
  into: string
): SlashCommandSuggestion[] {
  // Only Knotport's own row folds; `into` may be the host's (a plain `/clear`).
  const folded = rows.find((row) => row.name === from && row.knotportOwned)
  if (!folded || !rows.some((row) => row.name === into)) {
    return rows
  }
  return rows
    .filter((row) => row !== folded)
    .map((row) => (row.name === into ? withAlias(row, from) : row))
}

/** Folds rows that do the same thing: `/btw` into `/side`, `/new` into `/clear`, and `/plan` with
 *  `/default` into the one switch that does something now. Typing a folded name still runs it. */
export function foldNativeChatSlashCommands(
  commands: readonly SlashCommandSuggestion[],
  options: { planModeActive?: boolean } = {}
): SlashCommandSuggestion[] {
  let rows = foldInto(foldInto([...commands], 'btw', 'side'), 'new', 'clear')
  const plan = rows.find((row) => row.name === 'plan' && row.knotportOwned)
  const build = rows.find((row) => row.name === 'default' && row.knotportOwned)
  if (plan && build) {
    // The hidden one stays typeable: the host still runs `/plan` and `/default` as typed.
    const hidden = options.planModeActive ? plan : build
    rows = rows.filter((row) => row !== hidden)
  }
  return rows
}

/** The alias a non-empty query matched when the row's own name does not, shown as `also /btw`. */
export function nativeChatSlashAliasMatch(
  command: Pick<SlashCommandSuggestion, 'name' | 'aliases'>,
  query: string
): string | null {
  const normalized = query.toLowerCase()
  if (!normalized || command.name.toLowerCase().includes(normalized)) {
    return null
  }
  return command.aliases?.find((alias) => alias.toLowerCase().startsWith(normalized)) ?? null
}
