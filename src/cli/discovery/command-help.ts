import { CLI_GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { supportsBrowserPageFlag } from '../arguments/args'
import type { CommandSpec } from './command-spec'
import { resolveFlagHelp } from './flag-help'

/** `<cmd> --help` stays within this many bytes; `help <cmd> --notes` has no limit. */
export const COMMAND_HELP_BYTE_BUDGET = 1500
const OPTION_LINE_MAX_BYTES = 120
const GLOBAL_FLAGS: ReadonlySet<string> = new Set(CLI_GLOBAL_FLAGS)

function displayedFlags(spec: CommandSpec): string[] {
  if (spec.argumentMode === 'passthrough') {
    return []
  }
  return supportsBrowserPageFlag(spec) ? [...spec.allowedFlags, 'page'] : spec.allowedFlags
}

function bytes(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

function shorten(line: string, maxBytes: number): string {
  if (bytes(line) <= maxBytes) {
    return line
  }
  const cut = line.slice(0, maxBytes - 3)
  const space = cut.lastIndexOf(' ')
  return `${(space > maxBytes / 2 ? cut.slice(0, space) : cut).trimEnd()}...`
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function commandNotesHint(spec: CommandSpec, optionsCut: boolean): string | null {
  const parts = [
    ...(spec.notes?.length ? [plural(spec.notes.length, 'note')] : []),
    ...(spec.examples?.length ? [plural(spec.examples.length, 'example')] : []),
    ...(optionsCut ? ['full option help'] : [])
  ]
  return parts.length > 0
    ? `${parts.join(', ')}: knotport help ${spec.path.join(' ')} --notes`
    : null
}

// Flags outside [...] in the usage line are required (or one of a required choice).
function requiredFlags(usage: string): Set<string> {
  let depth = 0
  let outside = ''
  // Later usage lines, when present, explain modes rather than list flags.
  for (const char of usage.split('\n')[0] ?? '') {
    depth += char === '[' ? 1 : char === ']' ? -1 : 0
    outside += depth === 0 && char !== ']' ? char : ' '
  }
  return new Set([...outside.matchAll(/--([a-z0-9][a-z0-9-]*)/g)].map((match) => match[1]))
}

function compactLines(spec: CommandSpec, flags: string[], described: number): string[] {
  const lines = [`Usage: ${spec.usage}`, '', spec.summary]
  if (flags.length > 0) {
    lines.push('', 'Options:')
    for (const flag of flags.slice(0, described)) {
      lines.push(`  ${shorten(resolveFlagHelp(spec, flag), OPTION_LINE_MAX_BYTES)}`)
    }
    if (described < flags.length) {
      lines.push(`  (${flags.length - described} more options)`)
    }
  }
  const optionsCut =
    described < flags.length ||
    flags.some((flag) => bytes(resolveFlagHelp(spec, flag)) > OPTION_LINE_MAX_BYTES)
  const hint = commandNotesHint(spec, optionsCut)
  if (hint) {
    lines.push('', hint)
  }
  return lines
}

/** Usage, summary and one line per option, as many described as the byte budget allows. */
export function formatCommandHelp(spec: CommandSpec): string {
  const required = requiredFlags(spec.usage)
  const flags = displayedFlags(spec)
    // Global flags apply to every command and are described once in the root help.
    .filter((flag) => !GLOBAL_FLAGS.has(flag))
    .sort((a, b) => Number(required.has(b)) - Number(required.has(a)))
  for (let described = flags.length; described > 0; described--) {
    const text = compactLines(spec, flags, described).join('\n')
    if (bytes(text) <= COMMAND_HELP_BYTE_BUDGET) {
      return text
    }
  }
  return compactLines(spec, flags, 0).join('\n')
}

/** Everything the spec says: usage, every option in full, notes and examples. */
export function formatCommandNotes(spec: CommandSpec): string {
  const lines = [`Usage: ${spec.usage}`, '', spec.summary]
  const flags = displayedFlags(spec)
  if (flags.length > 0) {
    lines.push('', 'Options:', ...flags.map((flag) => `  ${resolveFlagHelp(spec, flag)}`))
  }
  if (spec.notes && spec.notes.length > 0) {
    lines.push('', 'Notes:', ...spec.notes.map((note) => `  ${note}`))
  }
  if (spec.examples && spec.examples.length > 0) {
    lines.push('', 'Examples:', ...spec.examples.map((example) => `  $ ${example}`))
  }
  return lines.join('\n')
}
