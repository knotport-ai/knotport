import { levenshtein } from '../../shared/text/edit-distance'
import { findCommandSpec, matches } from '../arguments/args'
import { isDiscoverableBy, resolveCliCallerRole } from './caller-role'
import type { CliCallerRole, CommandSpec } from './command-spec'

const MAX_RELATED = 3

export type CommandErrorFacts = {
  callerRole: CliCallerRole
  usage?: string
  relatedCommands?: string[]
}

/** What the error reporter needs from the command table, so it never loads the table itself:
 *  the usage line, and the sibling verbs nearest the failing one that this caller can discover. */
export function commandErrorFacts(
  specs: readonly CommandSpec[],
  commandPath: string[],
  role: CliCallerRole = resolveCliCallerRole()
): CommandErrorFacts {
  const spec = findCommandSpec([...specs], commandPath)
  if (!spec) {
    return { callerRole: role }
  }
  const group = spec.path.slice(0, -1)
  const verb = spec.path.at(-1) ?? ''
  const relatedCommands = specs
    .filter(
      (candidate) =>
        candidate !== spec &&
        candidate.path.length === spec.path.length &&
        matches(candidate.path.slice(0, -1), group) &&
        isDiscoverableBy(candidate, role)
    )
    .map((candidate) => ({
      command: candidate.path.join(' '),
      distance: levenshtein(verb, candidate.path.at(-1) ?? '')
    }))
    .sort((a, b) => a.distance - b.distance || a.command.localeCompare(b.command))
    .slice(0, MAX_RELATED)
    .map((entry) => `knotport ${entry.command}`)
  return {
    callerRole: role,
    // Later usage lines, when present, explain modes; the first is the signature.
    usage: spec.usage.split('\n')[0],
    ...(relatedCommands.length > 0 ? { relatedCommands } : {})
  }
}
