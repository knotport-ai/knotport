import type { CliCallerRole, CommandSpec } from './command-spec'
import { effectiveAllowedFlags } from '../arguments/args'
import { isDiscoverableBy, resolveCliCallerRole } from './caller-role'

const SCHEMA_VERSION = 1

export type AgentContextCommand = {
  command: string
  path: string[]
  aliases: string[][]
  argumentMode: 'parsed' | 'passthrough'
  summary: string
  usage: string
  flags: string[]
  positionalArgs: string[]
  variadicPositional?: boolean
  repeatableFlags?: string[]
  visibility?: CliCallerRole[]
  examples: string[]
  notes: string[]
}

export type AgentContextSchema = {
  schemaVersion: number
  /** The discovery view these commands were chosen for; it grants no authority. */
  role: CliCallerRole
  commandCount: number
  commands: AgentContextCommand[]
}

export function agentContextCommand(spec: CommandSpec): AgentContextCommand {
  return {
    command: spec.path.join(' '),
    path: spec.path,
    aliases: spec.aliases ?? [],
    argumentMode: spec.argumentMode ?? 'parsed',
    summary: spec.summary,
    usage: spec.usage,
    // Include globals and conditional flags so discovery matches validation.
    flags: effectiveAllowedFlags(spec),
    positionalArgs: spec.positionalArgs ?? [],
    ...(spec.variadicPositional ? { variadicPositional: true } : {}),
    ...(spec.repeatableFlags ? { repeatableFlags: spec.repeatableFlags } : {}),
    ...(spec.visibility ? { visibility: [...spec.visibility] } : {}),
    examples: spec.examples ?? [],
    notes: spec.notes ?? []
  }
}

export function buildAgentContext(
  specs: CommandSpec[],
  role: CliCallerRole = resolveCliCallerRole()
): AgentContextSchema {
  const commands = specs
    // Hidden commands dispatch but stay off discovery surfaces; role-scoped ones show to their roles.
    .filter((spec) => isDiscoverableBy(spec, role))
    .map(agentContextCommand)
    .sort((a, b) => a.command.localeCompare(b.command))
  return {
    schemaVersion: SCHEMA_VERSION,
    role,
    commandCount: commands.length,
    commands
  }
}

export function formatAgentContextSummary(schema: AgentContextSchema): string {
  return [
    `${schema.commandCount} commands for the ${schema.role} role (schema v${schema.schemaVersion}).`,
    'Run `knotport agent-context --json` for the full machine-readable command schema.'
  ].join('\n')
}
