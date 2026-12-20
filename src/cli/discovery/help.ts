import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'
import type { CliCallerRole, CommandSpec } from './command-spec'
import { findCommandSpec, isCommandGroup, matches } from '../arguments/args'
import { unknownCommandData } from './command-suggestion'
import { ROOT_HELP_TEXT_PRIMARY } from './root-help-text-primary'
import { ROOT_HELP_TEXT_SECONDARY } from './root-help-text-secondary'
import { isDiscoverableBy, resolveCliCallerRole } from './caller-role'
import { formatCommandHelp, formatCommandNotes } from './command-help'
import { formatCommandSearch, searchCommands } from './command-search'
import { agentContextCommand } from './agent-context'

export { formatCommandHelp, formatCommandNotes } from './command-help'
export { formatFlagHelp } from './flag-help'

const ROOT_HELP_TEXT = [ROOT_HELP_TEXT_PRIMARY, ROOT_HELP_TEXT_SECONDARY].join('\n')
// Command lines only: leaves `name:knotport`, paths, `knotport://`, `knotport-ide` and quoted `knotport` names intact.
const CLI_COMMAND_WORD = /(^|[\s`(])knotport(?=\s|$)/gm
/** `<group> --help` stays within this many bytes. */
export const GROUP_HELP_BYTE_BUDGET = 2000

export type HelpOptions = {
  /** `help <cmd> --notes`: every option in full, notes and examples. */
  notes?: boolean
  /** `help --search <words>`: the best matching commands the caller can discover. */
  search?: string
  json?: boolean
  /** Defaults to the role of this process (bot chat, dispatched worker, or anyone else). */
  role?: CliCallerRole
}

/** Prints help and says whether it named something real, so a typo can exit non-zero. */
export function printHelp(
  specs: CommandSpec[],
  commandPath: string[] = [],
  options: HelpOptions = {}
): boolean {
  const output = formatHelp(specs, commandPath, options)
  console.log(output.text)
  return output.found
}

export function formatHelp(
  specs: CommandSpec[],
  commandPath: string[],
  options: HelpOptions = {}
): { text: string; found: boolean } {
  const role = options.role ?? resolveCliCallerRole()
  if (options.search !== undefined) {
    const query = options.search.trim()
    const found = searchCommands(specs, query, role)
    const text = options.json
      ? JSON.stringify(
          {
            query,
            role,
            matches: found.map(({ command, summary, usage }) => ({ command, summary, usage }))
          },
          null,
          2
        )
      : formatCommandSearch(query, found)
    return { text: withInvokedCliCommand(text), found: found.length > 0 }
  }
  const exactSpec = findCommandSpec(specs, commandPath)
  if (exactSpec) {
    const text = options.json
      ? JSON.stringify(agentContextCommand(exactSpec), null, 2)
      : options.notes
        ? formatCommandNotes(exactSpec)
        : formatCommandHelp(exactSpec)
    return { text: withInvokedCliCommand(text), found: true }
  }
  if (isCommandGroup(specs, commandPath)) {
    return { text: withInvokedCliCommand(formatGroupHelp(specs, commandPath, role)), found: true }
  }
  if (commandPath.length > 0) {
    const { nextSteps } = unknownCommandData(specs, commandPath)
    const recovery = [
      ...nextSteps,
      'Run `knotport help --search <words>` to find a command, or `knotport --help` for every group.'
    ]
    const text = `Unknown command: ${commandPath.join(' ')}\n${recovery.map((step) => `Next step: ${step}`).join('\n')}`
    return { text: withInvokedCliCommand(text), found: false }
  }
  return { text: withInvokedCliCommand(ROOT_HELP_TEXT), found: true }
}

function withInvokedCliCommand(text: string): string {
  const command = resolveInvokedCliCommand()
  return command === 'knotport'
    ? text
    : text.replace(CLI_COMMAND_WORD, (_match, prefix: string) => `${prefix}${command}`)
}

function bytes(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

function memberLine(name: string, summary: string, maxBytes = Infinity): string {
  const line = `  ${name.padEnd(18)} ${summary}`
  return bytes(line) <= maxBytes ? line : `${line.slice(0, maxBytes - 3).trimEnd()}...`
}

/** Member lines, with nested groups folded to one line of their verbs. */
function foldedMembers(members: CommandSpec[], depth: number): [string, string][] {
  const rows: { name: string; summary: string; verbs: string[] | null }[] = []
  const nested = new Map<string, string[]>()
  for (const spec of members) {
    const [head = '', ...rest] = spec.path.slice(depth)
    if (rest.length === 0) {
      rows.push({ name: head, summary: spec.summary, verbs: null })
      continue
    }
    let verbs = nested.get(head)
    if (!verbs) {
      verbs = []
      nested.set(head, verbs)
      rows.push({ name: `${head} <command>`, summary: '', verbs })
    }
    verbs.push(rest.join(' '))
  }
  return rows.map((row) => [row.name, row.verbs ? row.verbs.join(', ') : row.summary])
}

export function formatGroupHelp(
  specs: CommandSpec[],
  groupPath: string[],
  role: CliCallerRole = resolveCliCallerRole()
): string {
  const group = groupPath.join(' ')
  const members = specs.filter(
    (spec) =>
      spec.path.length > groupPath.length &&
      matches(spec.path.slice(0, groupPath.length), groupPath)
  )
  const visible = members.filter((spec) => isDiscoverableBy(spec, role))
  // A group of only commands this caller cannot discover was typed by name, so it lists them.
  const listed = visible.length > 0 ? visible : members
  const render = (rows: [string, string][], maxLine?: number): string =>
    [
      `Usage: knotport ${group} <command> [options]`,
      '',
      'Commands:',
      ...rows.map(([name, summary]) => memberLine(name, summary, maxLine)),
      '',
      `Run \`knotport ${group} <command> --help\` for command-specific usage.`
    ].join('\n')
  const flat: [string, string][] = listed.map((spec) => [
    spec.path.slice(groupPath.length).join(' '),
    spec.summary
  ])
  const full = render(flat)
  if (bytes(full) <= GROUP_HELP_BYTE_BUDGET) {
    return full
  }
  const folded = foldedMembers(listed, groupPath.length)
  for (let maxLine = 200; maxLine >= 40; maxLine -= 10) {
    const text = render(folded, maxLine)
    if (bytes(text) <= GROUP_HELP_BYTE_BUDGET) {
      return text
    }
  }
  return render(folded, 40)
}
