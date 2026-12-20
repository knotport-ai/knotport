import { afterEach, describe, expect, it, vi } from 'vitest'

import { findCommandSpec, parseArgs, resolveHelpRequest } from '../arguments/args'
import { specPaths } from './command-spec'
import { COMMAND_SPECS } from '../specs'
import { buildAgentContext } from './agent-context'
import { CLI_CALLER_ROLES, resolveCliCallerRole } from './caller-role'
import { COMMAND_HELP_BYTE_BUDGET } from './command-help'
import { SEARCH_HELP_BYTE_BUDGET } from './command-search'
import { resolveFlagHelp } from './flag-help'
import { formatCommandHelp, formatGroupHelp, formatHelp, GROUP_HELP_BYTE_BUDGET } from './help'

// The commands agents ask help for most, worker-start first by a wide margin.
const MOST_REQUESTED = [
  'orchestration worker-start',
  'orchestration worker-show',
  'orchestration worker-read',
  'orchestration worker-list',
  'orchestration worker-stop',
  'orchestration send',
  'orchestration check',
  'orchestration reply',
  'orchestration task-create',
  'orchestration task-update',
  'orchestration ask',
  'orchestration inbox',
  'linear issue',
  'linear search',
  'linear list-issues',
  'linear comment add',
  'bot item add',
  'bot item set',
  'bot item deliver',
  'bot item comment',
  'bot item done',
  'bot item list',
  'bot item show',
  'bot reply',
  'slack find',
  'slack read',
  'terminal read',
  'terminal send',
  'worktree create',
  'friction report'
]

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

function spec(command: string) {
  const found = findCommandSpec(COMMAND_SPECS, command.split(' '))
  if (!found) {
    throw new Error(`No spec for ${command}`)
  }
  return found
}

function bytes(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('compact command help', () => {
  it('renders each of the 30 most requested commands within 1,500 bytes', () => {
    expect(MOST_REQUESTED).toHaveLength(30)
    const sizes = Object.fromEntries(
      MOST_REQUESTED.map((command) => [command, bytes(formatCommandHelp(spec(command)))])
    )
    for (const [command, size] of Object.entries(sizes)) {
      expect(size, command).toBeLessThanOrEqual(COMMAND_HELP_BYTE_BUDGET)
    }
    // The old full dump of worker-start ran to about 9 KB.
    expect(sizes['orchestration worker-start']).toBeGreaterThan(1000)
  })

  it('keeps every command and every group within its budget for every role', () => {
    for (const commandSpec of COMMAND_SPECS) {
      expect(bytes(formatCommandHelp(commandSpec)), commandSpec.path.join(' ')).toBeLessThanOrEqual(
        COMMAND_HELP_BYTE_BUDGET
      )
    }
    const groups = new Set(
      COMMAND_SPECS.flatMap((commandSpec) =>
        commandSpec.path
          .slice(0, -1)
          .map((_, depth) => commandSpec.path.slice(0, depth + 1).join(' '))
      )
    )
    for (const role of CLI_CALLER_ROLES) {
      for (const group of groups) {
        const text = formatGroupHelp(COMMAND_SPECS, group.split(' '), role)
        expect(bytes(text), `${role}: ${group}`).toBeLessThanOrEqual(GROUP_HELP_BYTE_BUDGET)
      }
    }
  })

  it('shows usage, summary and options, and points at --notes instead of printing them', () => {
    const workerStart = spec('orchestration worker-start')
    const text = formatCommandHelp(workerStart)
    expect(text.startsWith(`Usage: ${workerStart.usage}`)).toBe(true)
    expect(text).toContain(workerStart.summary)
    // Required flags come first and carry their own help.
    expect(text).toContain('  --spec <text>')
    expect(text).toContain('  --agent <agent>        Agent id enabled on the worker server')
    expect(text).not.toContain('Notes:')
    expect(text.split('\n').at(-1)).toBe(
      `${workerStart.notes?.length} notes, full option help: knotport help orchestration worker-start --notes`
    )
  })

  it('prints every note, example and option with help <cmd> --notes', () => {
    const workerStart = spec('orchestration worker-start')
    const notes = formatHelp(COMMAND_SPECS, workerStart.path, { notes: true })
    expect(notes.found).toBe(true)
    expect(notes.text).toContain('Notes:')
    for (const note of workerStart.notes ?? []) {
      expect(notes.text).toContain(note)
    }
    expect(notes.text).toContain('--environment <selector>')
    const friction = formatHelp(COMMAND_SPECS, ['friction', 'report'], { notes: true }).text
    expect(friction).toContain('Examples:')
    expect(friction).toContain('$ knotport friction report --kind truncated-output')
  })

  it('reads help <cmd> --notes, <cmd> --help and help --search from the command line', () => {
    const parse = (argv: string[]) =>
      resolveHelpRequest(parseArgs(argv, COMMAND_PATHS, COMMAND_SPECS))
    expect(parse(['help', 'bot', 'item', 'deliver', '--notes'])).toEqual({
      path: ['bot', 'item', 'deliver'],
      notes: true,
      json: false
    })
    // --notes is a switch, so it never swallows the next word.
    expect(parse(['help', '--notes', 'bot', 'item', 'deliver'])?.path).toEqual([
      'bot',
      'item',
      'deliver'
    ])
    expect(parse(['bot', 'item', 'deliver', '--help'])?.notes).toBe(false)
    expect(parse(['help', '--search', 'deliver', 'item', '--json'])).toEqual({
      path: [],
      notes: false,
      search: 'deliver item',
      json: true
    })
    expect(parse(['bot', 'item', 'deliver', '7'])).toBeNull()
  })
})

describe('role-scoped discovery', () => {
  it('reads the role from the bot token, the bot id, or a worker handle', () => {
    expect(resolveCliCallerRole({})).toBe('operator')
    expect(resolveCliCallerRole({ KNOTPORT_BOT_TOOLS_TOKEN: 'grant' })).toBe('bot')
    expect(resolveCliCallerRole({ KNOTPORT_BOT_ID: 'bot_1' })).toBe('bot')
    expect(resolveCliCallerRole({ KNOTPORT_TERMINAL_HANDLE: 'structworker_1' })).toBe('worker')
    expect(resolveCliCallerRole({ KNOTPORT_TERMINAL_HANDLE: 'term_1' })).toBe('operator')
  })

  it('finds bot item deliver with help --search for a bot, and not for an operator', () => {
    const forBot = formatHelp(COMMAND_SPECS, [], { search: 'deliver', role: 'bot' })
    expect(forBot.found).toBe(true)
    expect(forBot.text).toContain('bot item deliver')
    expect(bytes(forBot.text)).toBeLessThanOrEqual(SEARCH_HELP_BYTE_BUDGET)
    const forOperator = formatHelp(COMMAND_SPECS, [], { search: 'deliver', role: 'operator' })
    expect(forOperator.found).toBe(false)
    expect(forOperator.text).not.toContain('bot item deliver')
    // A misspelled word still finds it.
    expect(formatHelp(COMMAND_SPECS, [], { search: 'delivr item', role: 'bot' }).text).toContain(
      'bot item deliver'
    )
    const wide = formatHelp(COMMAND_SPECS, [], {
      search: 'worker start read list stop',
      role: 'bot'
    })
    expect(bytes(wide.text)).toBeLessThanOrEqual(SEARCH_HELP_BYTE_BUDGET)
  })

  it('surfaces worktree ps when searching for agents or workers status', () => {
    for (const query of ['agents', 'workers status', 'workers status agents', 'running activity']) {
      const result = formatHelp(COMMAND_SPECS, [], { search: query, role: 'bot' })
      expect(result.found, query).toBe(true)
      expect(result.text, query).toContain('worktree ps')
      expect(bytes(result.text), query).toBeLessThanOrEqual(SEARCH_HELP_BYTE_BUDGET)
    }
    expect(bytes(formatCommandHelp(spec('worktree ps')))).toBeLessThanOrEqual(
      COMMAND_HELP_BYTE_BUDGET
    )
  })

  it('surfaces the owner decision ask (bot item set) when a bot searches approval words', () => {
    for (const query of ['decision gate', 'escalation', 'approve', 'owner approval escalation']) {
      const result = formatHelp(COMMAND_SPECS, [], { search: query, role: 'bot' })
      expect(result.found, query).toBe(true)
      expect(result.text, query).toContain('bot item set')
      expect(bytes(result.text), query).toBeLessThanOrEqual(SEARCH_HELP_BYTE_BUDGET)
    }
    expect(
      formatHelp(COMMAND_SPECS, [], { search: 'escalation', role: 'operator' }).text
    ).not.toContain('bot item set')
    expect(bytes(formatCommandHelp(spec('bot item set')))).toBeLessThanOrEqual(
      COMMAND_HELP_BYTE_BUDGET
    )
  })

  it('reads the role from the environment when none is passed', () => {
    vi.stubEnv('KNOTPORT_BOT_TOOLS_TOKEN', 'grant')
    expect(formatHelp(COMMAND_SPECS, [], { search: 'deliver' }).text).toContain('bot item deliver')
    expect(buildAgentContext(COMMAND_SPECS).role).toBe('bot')
  })

  it('lists bot item commands in agent-context --json only for bots, and hidden aliases for no one', () => {
    // What `agent-context --json` prints for the role.
    const commandsFor = (role: 'bot' | 'worker' | 'operator'): string[] => {
      const printed: { commands: { command: string }[] } = JSON.parse(
        JSON.stringify(buildAgentContext(COMMAND_SPECS, role))
      )
      return printed.commands.map((entry) => entry.command)
    }
    const bot = commandsFor('bot')
    const operator = commandsFor('operator')
    for (const verb of [
      'add',
      'set',
      'deliver',
      'comment',
      'done',
      'cancel',
      'link',
      'list',
      'show'
    ]) {
      expect(bot).toContain(`bot item ${verb}`)
      expect(operator).not.toContain(`bot item ${verb}`)
    }
    for (const role of CLI_CALLER_ROLES) {
      const commands = commandsFor(role)
      expect(commands).not.toContain('orchestration worker-retain')
      expect(commands).not.toContain('orchestration approve')
    }
    expect(
      buildAgentContext(COMMAND_SPECS, 'bot').commands.find(
        (entry) => entry.command === 'bot item deliver'
      )?.visibility
    ).toEqual(['bot'])
  })

  it('shows bot items in bot group help for bots, and to anyone who types the item group', () => {
    expect(formatGroupHelp(COMMAND_SPECS, ['bot'], 'bot')).toMatch(/item .*deliver/)
    expect(formatGroupHelp(COMMAND_SPECS, ['bot'], 'operator')).not.toContain('deliver')
    expect(formatGroupHelp(COMMAND_SPECS, ['bot', 'item'], 'operator')).toContain('  deliver ')
    // Typed by name, a command answers with its help whatever the role.
    expect(formatHelp(COMMAND_SPECS, ['bot', 'item', 'deliver'], { role: 'operator' }).found).toBe(
      true
    )
  })

  it('keeps compatibility aliases hidden, never role-scoped', () => {
    expect(spec('orchestration worker-retain').hidden).toBe(true)
    expect(spec('orchestration approve').hidden).toBe(true)
    expect(spec('orchestration approve').visibility).toBeUndefined()
    for (const verb of ['add', 'set', 'deliver', 'list']) {
      expect(spec(`bot item ${verb}`).hidden).toBeUndefined()
      expect(spec(`bot item ${verb}`).visibility).toEqual(['bot'])
    }
  })
})

describe('flag help from one source', () => {
  it('resolves command, group and shared help without per-command code', () => {
    expect(resolveFlagHelp(spec('linear list-issues'), 'workspace')).toContain('<id|all>')
    expect(resolveFlagHelp(spec('linear issue'), 'workspace')).toBe(
      '--workspace <id>      Connected Linear workspace id'
    )
    expect(resolveFlagHelp(spec('linear comment add'), 'body')).toContain(
      'Linear comment or issue body'
    )
    expect(resolveFlagHelp(spec('orchestration worker-list'), 'full')).toContain('full record')
    expect(resolveFlagHelp(spec('account add'), 'agent')).toContain('(default claude)')
    expect(resolveFlagHelp(spec('account list'), 'agent')).toContain('antigravity')
    expect(resolveFlagHelp(spec('computer hotkey'), 'key')).toContain('CmdOrCtrl+A')
    expect(resolveFlagHelp(spec('bot item deliver'), 'summary-file')).toBe(
      '--summary-file <path>  Read --summary from a file'
    )
    expect(resolveFlagHelp(spec('orchestration send'), 'body-file')).toContain('or stdin (-)')
  })
})
